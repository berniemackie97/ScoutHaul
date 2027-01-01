import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { Agent } from "../agent/agent";
import { portalOrigins } from "../agent/config";
import { parseBridgeRequest, parsePanelRequest, parsePopupRequest, type AgentResponse, type BridgeRequest, type BridgeStatus, type PanelRequest, type PopupRequest } from "../agent/messages";
import { afterUpdate } from "../agent/governor";
import { assistsItem, pairingItem, portalItem, queuedItem, runningItem, updateGovernors } from "../agent/storage";
import { ListingAssistant } from "../listing/assistant";
import { SyncTabs } from "../agent/transport";

const heartbeatAlarm = "haulscout-heartbeat";

export default defineBackground(() => {
  const tabs = new SyncTabs();
  const agent = new Agent({ tabs });
  const assistant = new ListingAssistant(agent.api);

  // Whatever a stopped background was in the middle of is over: start clean, and close any sync tab
  // it left open.
  void Promise.all([runningItem.setValue(null), queuedItem.setValue([]), tabs.sweep(), assistant.sweep()]);

  // The heartbeat is an alarm, not a timer: it survives the background being stopped between checks.
  const ensureAlarm = () => browser.alarms.create(heartbeatAlarm, { periodInMinutes: 1, delayInMinutes: 0.1 });
  browser.runtime.onInstalled.addListener(({ reason }) => {
    void ensureAlarm();
    if (reason === "update") {
      void updateGovernors((states) => Object.fromEntries(Object.entries(states).map(([platform, state]) => [platform, afterUpdate(state)])));
    }
  });
  browser.runtime.onStartup.addListener(() => void ensureAlarm());
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === heartbeatAlarm) {
      void agent.checkIn().then(() => assistant.runAutoQueue());
    }
  });

  // Access to a marketplace was just granted: find out who this browser is signed in as there. Taken
  // away: tell HaulScout, so it stops handing this browser that marketplace's work.
  browser.permissions.onAdded.addListener(() => void agent.checkSessions({ force: true }));
  browser.permissions.onRemoved.addListener(() => void agent.checkIn());

  // A marketplace page finishing in one of the operator's tabs may mean they just signed in, or got
  // through a security check; the agent looks again. The browser gives the extension the address
  // only of pages it may read, so no other browsing is seen.
  // A change of address counts too: a sign-in form can open without a page load.
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    if ((change.status === "complete" || change.url !== undefined) && tab.url) {
      void agent.noticePage(tabId, tab.url);
      void assistant.noticePage(tabId, tab.url);
    }
  });
  browser.tabs.onRemoved.addListener((tabId) => void assistant.letGo(tabId));

  browser.runtime.onMessage.addListener((message: unknown, sender: Browser.runtime.MessageSender) => {
    if (fromPopup(sender)) {
      const request = parsePopupRequest(message);
      return request ? handlePopup(agent, assistant, request) : Promise.resolve({ ok: false, error: "Invalid request." });
    }

    const portal = portalOf(sender);
    if (portal) {
      void portalItem.setValue(portal);
      const request = parseBridgeRequest(message);
      return request ? handleBridge(agent, assistant, request) : Promise.resolve({ ok: false, error: "Invalid request." });
    }

    const panel = sender.id === browser.runtime.id && sender.tab?.id !== undefined ? parsePanelRequest(message) : null;
    return panel ? handlePanel(assistant, sender.tab!, panel) : undefined;
  });

  void ensureAlarm();
});

function fromPopup(sender: Browser.runtime.MessageSender): boolean {
  return sender.id === browser.runtime.id && (sender.url?.startsWith(browser.runtime.getURL("/")) ?? false) && sender.tab === undefined;
}

/** The portal address a message came from, when it came from the bridge on one. */
function portalOf(sender: Browser.runtime.MessageSender): string | null {
  if (sender.id !== browser.runtime.id || sender.tab === undefined) {
    return null;
  }

  return portalOrigins.find((origin) => sender.url?.startsWith(`${origin}/`)) ?? null;
}

async function handlePanel(assistant: ListingAssistant, tab: Browser.tabs.Tab, request: PanelRequest): Promise<AgentResponse> {
  if (tab.id === undefined || !((await assistsItem.getValue())[tab.id])) {
    return { ok: false, error: "Nothing is open in this tab." };
  }

  await (request.type === "listing-done" ? assistant.done(tab.id, tab.url, request.useThisPage) : assistant.letGo(tab.id));
  return { ok: true };
}

async function handlePopup(agent: Agent, assistant: ListingAssistant, request: PopupRequest): Promise<AgentResponse> {
  try {
    switch (request.type) {
      case "pair": {
        const pairing = await agent.pair(request.code, request.name);
        void agent.checkSessions({ force: true });
        return { ok: true, message: `Connected to ${pairing.organizationName}.` };
      }
      // Anything that reaches a marketplace is started, not awaited: it can take a minute, and the
      // popup follows it from storage — closing the popup must not look like stopping it.
      case "popup-opened":
        void agent.popupOpened();
        void assistant.refresh().catch(() => undefined);
        return { ok: true };
      case "refresh":
        void agent.checkSessions({ force: true });
        return { ok: true };
      case "scan":
        void agent.scanNow(request.channelAccountId, request.loop);
        return { ok: true };
      case "resume":
        void agent.resume(request.platform);
        return { ok: true };
      case "listing-start":
        return { ok: true, message: await assistant.start(request.taskId) };
      case "listing-auto-run":
        void assistant.runAutoQueue();
        return { ok: true, message: "Running auto queue." };
      case "disconnect":
        await agent.disconnect();
        return { ok: true };
      default:
        return { ok: false, error: "Unknown request." };
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function handleBridge(agent: Agent, assistant: ListingAssistant, request: BridgeRequest): Promise<BridgeStatus | AgentResponse> {
  switch (request.type) {
    case "status": {
      const pairing = await pairingItem.getValue();
      return {
        installed: true,
        version: browser.runtime.getManifest().version,
        paired: pairing !== null,
        agentName: pairing?.agentName ?? null,
        organizationName: pairing?.organizationName ?? null,
      };
    }
    case "wake":
      // Don't hold the page waiting on a whole scan; it learns the outcome from the hub.
      void agent.checkIn();
      return { ok: true };
    case "listing-start":
      try {
        return { ok: true, message: await assistant.start(request.taskId) };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "It could not be opened." };
      }
    default:
      return { ok: false, error: "Unknown request." };
  }
}
