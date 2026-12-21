# Agent rules (SmartFile)

Read `CLAUDE.md` first: it holds the project structure, commands and code style, and applies to every agent. `SMARTFILE_PLAN.md` holds the product plan.

Hard limits:

- Work only inside the worktree you were started in. Edit only the files your task names.
- Do not push, merge, rebase or switch branches. `origin` is the public upstream repository.
- Do not commit unless the task says so. Never add Co-Authored-By lines.
- No `sudo`. Do not grant, bypass or answer macOS privacy prompts.
- Use pnpm, never npm. Do not add or upgrade dependencies.
- Do not weaken, skip or delete a test to make it pass. Report the failure instead.

End with a short report: files changed, decisions made, and anything you did not verify.
