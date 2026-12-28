# Work on the code

You need [Node.js](https://nodejs.org) 24.15 or later. For the demo systems, also Python 3.11 or later.

## What is where

| Folder | What is in it |
| --- | --- |
| `Start-Studio.cmd`, `start-studio.sh` | Open the setup page |
| `studio/packages/core` | The model, the checks, the recommendations, and the builders for gateway settings, plugins and workspaces |
| `studio/packages/core/data` | The lists of systems, and what the demo systems offer |
| `studio/apps/web` | The web app |
| `studio/apps/api` | Its API: sign-in, storage, Azure, Microsoft Graph and the gateway |
| `studio/apps/local` | The setup page. It needs nothing but Node.js, so it opens right after somebody got the code |
| `studio/infra` | Bicep for everything in Azure |
| `studio/e2e` | The screen test |
| `demo-systems` | The 17 demo systems, and Contoso HR and CRM. In Python |

## The Studio

```bash
cd studio
npm ci
npm run check      # lint, format, types and tests
npm run build
npm run test:ui    # opens every screen in six sizes. Fails on scrolling, overlap or an accessibility problem
```

To run it with made-up data, build it, then set `STUDIO_MODE=sample`, `WEB_ROOT=apps/web/dist` and `PORT=8080`, and run `node apps/api/dist/server.mjs`.

The screen test uses Microsoft Edge. Set `BROWSER_CHANNEL` to `chrome` for Chrome.

## The demo systems

```bash
cd demo-systems
python -m venv .venv
. .venv/bin/activate          # Windows: .venv\Scripts\Activate.ps1
pip install -e ".[dev]"
ruff check . && pytest
```

**To add one,** write a module in `demo-systems/src/demo_systems/systems`. It declares the system, its records, its tools and the screens that show them. Then run `python -m demo_systems export`, which tells the Studio about it. A test fails if you forget.

## The lists of systems

`mcp-servers.json` and `rest-apis.json` in `studio/packages/core/data` have one system on each line. In the `studio` folder, `npm run catalog` tests every address again, the way Copilot would call it, but without a sign-in. With `-- --save` it keeps what it saw. What a system *needs* is a person's judgment, from the supplier's documentation.

## Update your own Studio

Open the start file, choose **Add or update**, then **Update everything**. Setup builds only what changed.
