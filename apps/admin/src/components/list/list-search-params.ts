/** Builds the next list URL: set or clear `q`, and always drop `page`. */
export function nextSearchParams(current: string, query: string): URLSearchParams {
  const params = new URLSearchParams(current);
  const trimmed = query.trim();
  if (trimmed) params.set("q", trimmed);
  else params.delete("q");
  params.delete("page");
  return params;
}
