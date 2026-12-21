---
inclusion: always
---

# Devcontainer Factory conventions

A CDK (TypeScript) app that builds, tests and publishes dev container images and
features to Amazon ECR when a zip is uploaded to S3. The README describes the
architecture.

## Layout

- `bin/` is the CDK app: it reads context and calls `buildFactory`.
- `lib/factory.ts` creates the stacks and validates them with cdk-nag.
  `lib/warehouse-stack.ts` holds the state (buckets, KMS keys, ECR repositories).
  `lib/pipeline/` has one stateless stack per image or feature, and `lib/constructs/`
  the portable constructs.
- `assets/buildspec/` has the CodeBuild buildspecs. They get their parameters only from
  environment variables that the stacks set.
- `examples/` are inputs for the factory (zipped and uploaded), not part of the app.
- `test/unit/` has the Jest tests: `factory.test.ts` tests through `buildFactory`,
  `buildspec.test.ts` validates the buildspecs, and `constructs/` has one test for each
  portable construct.
- `.github/` has the CI workflow and the Dependabot configuration.

## Checks

Run these before opening a pull request. The commit hooks run lint, the tests and synth.
CI runs them all on every pull request and every push to `main`.

```bash
npm ci
npx tsc --noEmit
npm run lint
npm run format:check
npm test
npx cdk synth --quiet   # needs no network or credentials; a finding fails it
npm audit --omit=dev --audit-level=high
```

- Run the CDK CLI as `npx cdk` or `npm run cdk --`. Do not assume a global `cdk`.
- Do not use `--legacy-peer-deps` or `--force`. `aws-cdk`, `aws-cdk-lib`, `constructs`
  and `cdk-nag` are pinned and must be bumped together (Dependabot groups them).
- The Node version is declared once, in `devEngines` in `package.json`. npm fails on any
  other version and CI reads it from there. The node feature of the dev container and the
  `@types/node` major (held by the ignore in `.github/dependabot.yml`) follow it, so move
  them together in one pull request.
- A dependency or runtime that is deliberately not kept current is an exception. Mark it
  with a comment that starts with `Exception:`, next to its Dependabot ignore or its pin,
  and say why it exists, what ends it and where its end-of-life date is published, if it
  has one. Prefer an exception that lapses by itself, such as ignoring the versions that
  fail and not a whole major. Read these comments before you update a dependency by hand.
- `tsconfig.json` lists the ambient `@types` packages in `types`, because TypeScript does
  not load them on its own. Add a package there when the code needs its globals.
- Treat a new warning from synth as a finding. Fix it, or acknowledge a verified false
  positive next to the code that causes it, with the reason. One warning is expected:
  with `accessLogsBucketName` set, CDK cannot add the logging permissions to the
  imported bucket. The deployer owns that bucket and grants them.

## Git workflow

- GitHub flow: branch from an up-to-date `main`, one logical change per branch and pull
  request, never commit to `main`, delete the branch after the merge. Name branches
  `<type>/<scope>-<topic>`, for example `fix/deps-cdk-alignment`.
- Commits follow Conventional Commits, `<type>(<scope>): <subject>`. Types: `feat`,
  `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `style`, `revert`.
  The scope names the area (`deps`, `pre-commit`, `devcontainer`, `warehouse`,
  `pipeline`, `buildspec`, `steering`, ...). The subject is imperative, lowercase, has
  no final period and stays within 72 characters. The body, wrapped at 72, says why.
  Mark breaking changes with `!` and a `BREAKING CHANGE:` footer.
- The pull request title is a Conventional Commit subject. Branches can land commit by
  commit (rebase merge), so every commit must pass the checks on its own.
- Hooks in `.pre-commit-config.yaml` run on every commit and check the message. Never
  bypass them (no `--no-verify`). pre-commit refuses to run while that file has
  unstaged changes, so commit it together with the change.
- Agents: work on a branch, show the diff and the proposed commit messages and wait for
  approval before committing, and do not push unless asked.
- `CHANGELOG.md` is generated, so do not edit it. `conventional-changelog` lists the
  features, fixes, performance improvements, reverts and breaking changes since the last
  release tag and hides the other types. A release is a pull request of its own, titled
  `chore(release): vX.Y.Z`. Set `version` in `package.json` (the heading comes from it)
  and run `npm run changelog` once, because every run prepends a section. Before the
  first tag use `npm run changelog -- --first-release`, which rewrites the file. A
  maintainer tags `vX.Y.Z` on `main` after the merge; agents do not tag.

## Code

- Prettier formats the code (`.prettierrc`). `npm run format` writes the changes and
  `npm run format:check` verifies them. `.prettierignore` lists the two AWS template
  files, which stay verbatim. Match the surrounding code and do not reformat lines you
  did not change. New files in `bin/` and `lib/` start with the MIT-0 license header.
- Model with constructs, deploy with stacks. Constructs and stacks take props. Only
  `bin/` reads CDK context. Validate a required prop once, where its value enters the
  app, and throw an `Error` that names the prop. Document props with JSDoc, including
  `@default`.
- A construct in `lib/constructs/` is portable, as if it were a package of its own. It
  imports nothing of the app, a prop is optional when the construct can create the
  resource, and the caller decides where a file such as a buildspec comes from.
- Keep state in `WarehouseStack` and keep pipeline stacks stateless. Stack and construct
  IDs are part of the contract: renaming a stateful resource replaces it.
- Prefer `grant*()` over hand-written policies. A `PolicyStatement` lists explicit
  actions and resources. Set removal policies and log retention explicitly.
- A cdk-nag acknowledgment (`Validations.of(...).acknowledge`) goes next to the code that
  causes the finding, on the narrowest construct, with a specific reason. Name the finding
  (`RuleId[finding]`) when its id is the same in every environment. When it is not, for
  example because it carries an account, a bootstrap qualifier or a namespace, acknowledge
  the rule on the role and pin the reviewed findings in a test. Synthesis fails on any
  finding that no acknowledgment covers, and a test shows that it does.
- Tests cover input handling and logic: conditions, loops, derived names and the scope of
  an acknowledgment. Do not assert a property that the code states literally. Test
  through `buildFactory`, the one function that `bin/` calls, so that a test needs no
  stack or bucket of its own. The portable constructs are the exception: each has a test
  with only its required props.

## Dev container inputs

- `devcontainer build` copies `privileged`, `capAdd`, `securityOpt`, `mounts`,
  `containerEnv`, `remoteUser` and the lifecycle commands (`postCreateCommand` and the
  others) into the image metadata, so users of the image can inherit them. Review them
  with care. `initializeCommand` is not copied (checked with CLI 0.91.0).
- Kiro needs a Linux image on x64 or ARM64 with glibc (no musl), a user with an absolute
  home directory, and `tar`.
- Pin tool versions in buildspecs and features, and do not pipe a downloaded script into
  a shell.
- An image repository rejects a push to a tag that exists, except `latest` and the tags
  that start with `dev-`. A buildspec pushes an image under one of those, or under a tag
  that is unique to the build. A feature repository stays mutable, because publishing a
  version moves the tags of its major and minor version, and `latest`.
