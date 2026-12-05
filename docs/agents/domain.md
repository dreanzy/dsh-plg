# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root, or
- **`GLOSSARY-MAP.md`** at the repo root if it exists: it points at one `GLOSSARY.md` per context. Read each one relevant to the topic.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in. In multi-context repos, also check `src/<context>/docs/adr/` for context-scoped decisions.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Single-context repo (most repos):

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

Multi-context repo (presence of `GLOSSARY-MAP.md` at the root):

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← system-wide decisions
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← context-specific decisions
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## This repo

本仓库的 context 单位是**包**，不是上面示例里的 `src/<context>/`：

```
/
├── GLOSSARY-MAP.md                  ← 指向每个 context 的术语表
├── GLOSSARY.md                      ← 装配语义、四个域共有的作用域词汇
├── docs/adr/                        ← 系统级决策
└── packages/
    ├── dsh-space-pack/
    │   ├── docs/model/GLOSSARY.md   ← 域级术语（模型、技能、MCP、插件四个域）
    │   ├── docs/skill/GLOSSARY.md
    │   └── docs/<域>/adr/           ← 域级决策
    ├── dsh-lsp-lens/GLOSSARY.md
    └── dsh-tui-*/GLOSSARY.md
```

域级术语从「包级」变成「域级」是 [ADR-0024](../adr/0024-remove-legacy-pack-directories.md) 的结果：旧四包目录删除，文档整体迁入 Space Pack。改术语时先看 `GLOSSARY-MAP.md` 里它在哪个 context，别在根术语表里重复定义域内词。
## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
