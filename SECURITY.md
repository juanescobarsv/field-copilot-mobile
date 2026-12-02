# Security policy

This repository is private. If you have access and find a vulnerability, report it privately and do not open a public issue or pull request.

- Use GitHub's private vulnerability reporting (Security tab, "Report a vulnerability") or message the owner on LinkedIn: https://www.linkedin.com/in/juanescobarsv/
- Include the affected package, steps to reproduce and the impact. Never include real secrets or tokens.
- Expect an acknowledgement within a few days. There is no bug bounty.

Scope notes: transcript text is untrusted data in every prompt, the web build is served behind Vercel Deployment Protection, and all data is synthetic. Never commit secrets; `.env` is gitignored.
