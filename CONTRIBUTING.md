# Contributing

Thanks for helping improve agent-mahder.

## Open an issue

1. Search existing issues to avoid duplicates.
2. Open a new issue and describe the problem or idea.
3. Include a short reproduction when reporting a bug: Node version, adapter, and the call that failed.

## Open a pull request

1. Fork the repository and clone your fork.
2. Create a branch from `main`:

   ```bash
   git checkout main
   git pull
   git checkout -b feat/short-description
   ```

3. Install dependencies and make your change:

   ```bash
   pnpm install
   pnpm lint
   pnpm build
   pnpm test
   ```

4. Commit with Conventional Commits, for example `feat: add sqlite storage adapter`.
5. Push your branch and open a pull request into `main`.
6. Describe what changed and how you tested it.

Keep pull requests small. One feature or fix per branch is easiest to review.
