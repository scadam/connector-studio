# Work on the code

You need [Node.js](https://nodejs.org) 24.15 or later. For the demo systems, also Python 3.11 or later.

## What is where

| Folder | What is in it |
| --- | --- |
| `Start-Studio.cmd`, `start-studio.sh` | Open the page of setup |
| `studio/packages/core` | The model, the checks, the recommendations, what each portal has about a connection, and the builders for gateway settings, plugins and workspaces |
| `studio/packages/microsoft` | How to talk to Microsoft Entra: apps, consents, and patience until they exist everywhere |
| `studio/packages/core/data` | The lists of systems, and what the demo systems offer |
| `studio/apps/web` | The web app |
| `studio/apps/web/public/apis` | A short description of each REST API in the list |
| `studio/apps/api` | Its API: sign-in, storage, Azure, Microsoft Graph and the gateways |
| `studio/apps/api/src/work` | The longer work, one job after the other: WIQD, Agent 365 and Power Platform |
| `studio/apps/setup` | Setup. It needs nothing but Node.js, so it opens right after somebody got the code |
| `studio/infra` | Bicep for everything in Azure |
| `studio/e2e` | The screen test |
| `vendor` | Empty. [Microsoft's module for path 5](../vendor/README.md) goes here |
| `demo-systems` | The 17 demo systems, and Contoso HR and CRM. In Python |

## The Studio

```bash
cd studio
npm ci
npm run check      # lint, format, types and tests
npm run build
npm run test:ui    # opens every screen in six sizes. Fails on scrolling, overlap or an accessibility problem
```

**To run it without a tenant,** for work on the pages, build it, then set `STUDIO_MODE=sample`, `WEB_ROOT=apps/web/dist` and `PORT=8080`, and run `node apps/api/dist/server.mjs`. Everything is made up then, and nothing leaves your PC.

The screen test uses Microsoft Edge. Set `BROWSER_CHANNEL` to `chrome` for Chrome. To test a few screens, or another window, run it with the start of their names and a size, such as `node e2e/run.mjs --only home,workspaces --size 1330x1110`. With `--shots <folder>` it keeps the pictures. With `--between` it drags the window through 104 sizes that aren't in the list, which finds what only happens in between.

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

`connectors.json` has the connectors of Power Platform, as a tenant listed them on the day at the top of the file. Nothing updates it by itself.

**To add a REST API,** add a line to the list, and a description to `studio/apps/web/public/apis` with the same ID. It is an OpenAPI file with the few operations that people need most. A few words of our own say how to sign in:

| Word | What it is for |
| --- | --- |
| `x-asks` | What somebody enters when they publish it, such as `[Email address, API token]` |
| `x-format` | How that becomes a header, such as `Bearer {}` or `Basic {}:{}` |
| `x-headers` | Headers that never change, such as the version of the API |
| `x-token-parameters` | What a request for a token needs besides the app and its secret |
| `x-reads: true` | A `POST` that only looks something up |

A test checks each entry against its description, and that an Azure gateway can use it.

## Update your own Studio

Open the start file, choose **Add or update**, then **Update everything**. Setup builds only what changed.
