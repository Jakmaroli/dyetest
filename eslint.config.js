import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["coverage/", "work/", "runs/"] },
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "max-lines": ["error", 250],
    },
  },
  { files: ["**/*.js"], ...tseslint.configs.disableTypeChecked },
);
