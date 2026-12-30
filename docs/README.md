# FirstMerge handbook

Everything needed to understand, run, change and operate FirstMerge, from the product down to each module. All documents are Markdown in this repository, and the diagrams are Mermaid, which GitHub renders in place.

## Start here

If you are new, read in this order. It takes about two hours and covers the whole system, plus one part in depth.

1. [PRODUCT.md](PRODUCT.md): what FirstMerge does, for whom, and how every screen behaves.
2. [architecture/HLD.md](architecture/HLD.md): the system on one page. Parts, data flows, deployment, security and failure modes.
3. [architecture/DESIGN-DECISIONS.md](architecture/DESIGN-DECISIONS.md): the key choices and trade-offs, with links to the full reasoning.
4. The low-level design of the part you will work on (below).
5. [DEVELOPMENT.md](DEVELOPMENT.md): set up, run the checks, and make your first change.

To learn the system design ideas behind each part, read [LEARNING.md](LEARNING.md) alongside the HLD. The HLD and each LLD have a "System design concepts in this document" table that links there.

## All documents

### Product and architecture

| Document | Answers |
|---|---|
| [PRODUCT.md](PRODUCT.md) | What does the product do, and what does each screen show? What is stored about users? |
| [architecture/HLD.md](architecture/HLD.md) | What are the parts, how do they talk, where do they run? |
| [architecture/DESIGN-DECISIONS.md](architecture/DESIGN-DECISIONS.md) | Why is it built this way, and what was rejected? |
| [LEARNING.md](LEARNING.md) | Which system design concepts does FirstMerge use, from the basics to advanced, and where in the code? |
| [../DECISIONS.md](../DECISIONS.md) | The full decision log (D1–D34), in the order the decisions were made |
| [../PLAN.md](../PLAN.md) | The original build plan and phases. Some parts changed; see DESIGN-DECISIONS section 8. |

### Low-level design

| Document | Covers |
|---|---|
| [architecture/LLD-api.md](architecture/LLD-api.md) | Spring Boot API and jobs: packages, database schema, GitHub sync, health scoring, claims, export, endpoints, auth, PR tracking, rate limits |
| [architecture/LLD-ai.md](architecture/LLD-ai.md) | Python AI module: curation, the brief pipeline and its checks, the batch job, keyword pages, the review explainer, the LLM client, evals |
| [architecture/LLD-web.md](architecture/LLD-web.md) | React app: routing, data files and schemas, each screen, the globe, auth on the client, security, motion |
| [architecture/LLD-pipelines.md](architecture/LLD-pipelines.md) | GitHub Actions jobs, deployment to Vercel and Render, Neon, backups, uptime, load testing, secrets inventory |

### Operating and contributing

| Document | Covers |
|---|---|
| [DEVELOPMENT.md](DEVELOPMENT.md) | Local setup, checks, change recipes, rules that are easy to break |
| [DEPLOY.md](DEPLOY.md) | First-time setup of every hosted service, in order |
| [RUNBOOK.md](RUNBOOK.md) | What to do when a check or a job fails, and how to restore a backup |
| [ACCESSIBILITY.md](ACCESSIBILITY.md) | What was checked for accessibility, and what is open |

### Evidence

| Location | Contains |
|---|---|
| [../evals/results/](../evals/results/) | Every AI eval report the README quotes |
| [../loadtest/results/](../loadtest/results/) | Load test summaries |
| [../data/curation-report.md](../data/curation-report.md) | Why each repo is in or out of the catalogue |

## Keeping the handbook true

- A PR that changes behaviour updates the matching document in the same PR.
- A new architectural or AI decision adds a `DECISIONS.md` entry and, if it changes a summary row, updates `DESIGN-DECISIONS.md`.
- AI quality and load numbers come from `evals/results/` and `loadtest/results/`. Any other number names its source and date.
- The code is the source of truth. If a document and the code disagree, fix the document.
