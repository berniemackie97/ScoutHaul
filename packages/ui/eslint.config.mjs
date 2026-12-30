import tseslint from "typescript-eslint";

/**
 * Library lint, matching the admin app's severity: findings are warnings, and `--max-warnings 0`
 * is what keeps the count from growing. Next's config is the wrong tool here — this package is
 * not a Next app, and `eslint-config-next` refuses to load outside one.
 */
export default tseslint.config(
  {
    ignores: ["**/node_modules/**", "**/dist/**", "**/.turbo/**", "**/coverage/**"],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
);
