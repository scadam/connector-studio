# How it works

What Connector Studio sets up, what it may do, and where its limits are. As of December 29, 2026. Measurements come from a demo tenant.

**On this page:** [What runs where](#what-runs-where) · [What it costs](#what-it-costs) · [Permissions](#permissions) · [Who a system sees](#who-a-system-sees) · [Network](#network) · [What reaches the gateway](#what-reaches-the-gateway) · [What stops a call](#what-stops-a-call) · [When a supplier changes a tool](#when-a-supplier-changes-a-tool) · [Following a call](#following-a-call) · [Records of a call](#records-of-a-call) · [Workspaces](#workspaces) · [Demo systems](#demo-systems) · [How a plugin is made](#how-a-plugin-is-made) · [Known limits](#known-limits) · [What isn't proven](#what-isnt-proven)

## What runs where

```mermaid
flowchart LR
    SETUP["Setup window on your PC<br/>with WIQD"]
    COPILOT["Copilot<br/>Chat, Cowork, Autopilot, Code"]
    subgraph azure["One resource group in your Azure"]
        STUDIO["The Studio"]
        GW["Azure AI Gateway"]
        PRIV["Private systems<br/>without a public address"]
        LOG["Call log"]
        DB[("Database")]
    end
    ATG["Agent 365<br/>Tooling Gateway"]
    CHECK["Purview and Defender"]
    SYS["Systems on the internet<br/>demo systems, MCP servers, REST APIs"]

    SETUP -- "deploys plugins" --> COPILOT
    SETUP -- "creates and updates" --> STUDIO
    COPILOT -- "path 1" --> SYS
    COPILOT -- "path 4" --> ATG --> SYS
    COPILOT -- "paths 2 and 3" --> GW
    STUDIO -- "publishes approved tools" --> GW
    STUDIO --> DB
    GW --> SYS
    GW -- "each call" --> CHECK
    GW --> PRIV
    GW --> LOG
```

| Part | Runs as | Holds |
| --- | --- | --- |
| **The Studio**, a web app and its API on Azure Container Apps | A managed identity for its own data. For everything else, the person who is signed in | Connections, approvals, plugins and history. No secrets |
| **Setup window**, a page that only your PC can open | You | A sign-in for the Azure CLI of its own, apart from the one you normally use |
| **Azure AI Gateway** | Managed identities | A supplier's key, if a connection needs one |
| **Demo systems**, and **Contoso HR and CRM** | A managed identity that may use one database | Made-up records |

The Studio's address is on the internet. Every request that returns data needs a signed-in person with one of its four roles: Viewer, Builder, Approver or Administrator. To let a colleague in, open **Enterprise applications** in the Microsoft Entra admin center, choose **Connector Studio**, and give them a role.

## What it costs

| What | A month |
| --- | --- |
| The Studio, the demo systems, database, network and call log | $60 |
| Azure AI Gateway | Free up to 10,000 requests, then $500 for each gateway |
| Option: Microsoft's gateway | Free |
| Option: Private system | $30 |
| Option: API Management | $150 |

These are list prices for East US 2 in December 2026. All gateways in a subscription share the free requests, and Azure starts to bill for more on January 1, 2027.

## Permissions

**Setup creates four sign-in apps** in Microsoft Entra, or five with API Management:

| App | What it is for |
| --- | --- |
| Connector Studio | Signs people in to the Studio |
| Connector Studio gateway | Lets the gateway pass on who asked |
| Copilot connections (Connector Studio) | Signs people in when Copilot first uses a connection. The only one that ever gets a client secret, and only Microsoft 365 keeps that |
| Contoso HR and CRM (demo system) | Stands for all demo systems |
| API Management tools (Connector Studio) | Only with that option |

**It agrees these permissions for everyone in the tenant.** All of them are delegated, so the Studio can never do more than the person who uses it.

| Service | Permissions |
| --- | --- |
| Azure Resource Manager | `user_impersonation` |
| Microsoft Graph | `User.Read`, `User.ReadBasic.All`, `GroupMember.Read.All`, `AuditLogsQuery.Read.All`, `InformationProtectionPolicy.Read`, `CopilotPackages.Read.All` |
| Azure AI Gateway | `Data.All` |
| The demo systems | `Tools.Access` |
| Agent 365, for WIQD, with the option **Microsoft's gateway** | `AgentTools.PublishMCPServer.All` |

## Who a system sees

If a system accepts Microsoft Entra sign-in, it sees the person who asked, on every path. So its own permissions apply. On your gateway, that works like this:

```mermaid
sequenceDiagram
    actor P as Person
    participant C as Copilot
    participant G as Azure AI Gateway
    participant E as Microsoft Entra
    participant D as Purview and Defender
    participant S as System

    P->>C: Asks a question
    C->>G: Calls a tool, as the person
    G->>G: Approved? Allowed? Within the limit?
    G->>E: Exchanges the sign-in
    E-->>G: One for this system, same person
    G->>D: Checks what is sent
    G->>S: Calls the tool, as the person
    S-->>G: Answers
    G->>D: Checks what came back
    G-->>C: Passes the answer on
```

For a system with an API key or an app of your own, a gateway uses one shared account. The Studio says so before anyone approves the connection.

**If each person signs in at the supplier,** as for most MCP servers, an Azure gateway can't pass that on yet. The Studio then advises the direct path or Microsoft's gateway. To show what such a system can do, it asks you to sign in once on the supplier's page, reads the list of tools, and forgets the sign-in.

## Network

| Subnet | Range | Used by |
| --- | --- | --- |
| `snet-apps` | 10.50.0.0/26 | The Studio and the public demo systems |
| `snet-private` | 10.50.1.0/26 | The private copies, which have no public address |
| `snet-gateway` | 10.50.2.0/24 | Everything that the gateway calls |
| `snet-endpoints` | 10.50.3.0/27 | The private connection to the database |

The database has no public address, and signing in to it with a key is switched off. Because every call to a system leaves through `snet-gateway`, that is the place for a firewall or a fixed outbound address. Setup adds neither, to keep a demo cheap. The gateway's link to a virtual network is still a preview.

## What reaches the gateway

Each connection becomes one tool server. This is an example, shortened. To see a real one, open a connection's **History** and choose **See what is created in Azure**.

```json
{
  "displayName": "Contoso HR and CRM",
  "toolServerType": "mcp",
  "accessState": "active",
  "allowList": ["contoso_get_leave_balance", "contoso_list_my_cases", "contoso_create_case"],
  "endpoints": [{
    "namespace": "contoso",
    "mode": "failClosed",
    "kind": "mcp",
    "mcp": { "endpoint": { "url": "https://system.example/mcp" }, "transport": "streamableHttp" },
    "authentication": { "oauth2": { "grantType": "tokenExchange" } }
  }],
  "policies": [
    { "type": "requestRateLimit", "count": 60, "period": "PT60S", "counterKey": ["identity"] },
    { "type": "toolThreatProtection", "preInvocation": true, "postInvocation": true }
  ]
}
```

- **`allowList` names each approved tool.** One that the supplier adds later stays unavailable until somebody approves it.
- **`accessState`** pauses and resumes the connection.
- **A REST API** is sent with its description, cut down to the approved operations. Every request also names the Studio, because some APIs turn away callers that don't say who they are.
- **Access** is a role on this one tool server, for the people or groups that you choose. The Studio removes it when you retire the connection.
- **A second tool server that ends in `-inspect`** lists every tool and blocks them all. The Studio uses it to notice changes.

**To register the gateway in Agent 365,** a Global Administrator agrees once, on the **Tools Gateway** page of the Microsoft 365 admin center. That covers every Azure gateway in the tenant. The Studio's page **Paths**, **Your gateways** shows how. The route of a call stays the same.

## What stops a call

| Reason | Who stops it | What Copilot gets |
| --- | --- | --- |
| Nobody approved the tool | Gateway | HTTP 400, `Unknown tool.` |
| No access, or no valid sign-in | Gateway | HTTP 403 or 401 |
| The connection is paused | Gateway | An error with the code `AccessBlockedByGateway` |
| Over the limit | Gateway | HTTP 429. Connecting and listing tools count too |
| Three calls to the system failed within a minute | Gateway | HTTP 503 for about a minute |
| The system gives the gateway no token, for example after a wrong secret | Gateway | HTTP 500, `configuration is invalid` |
| What the call contains | Defender, once you add a rule | Not tested |

**The checks of Purview and Defender record by default. They don't block.** To stop a call because of its content, add a rule in the Defender portal under **Settings**, **Security for AI**, **Policies & rules**, **Real-time protection**. It applies to every AI agent in the tenant.

**On the direct path, only the system itself stops a call.** Copilot can reach every tool that the system offers, whatever was approved. The Studio marks the others as **Still reachable**, and by default nobody can approve a tool that changes data there. Demo systems are exempt, because nothing real can change. You decide about such rules on the page **Governance**, **Rules**.

## When a supplier changes a tool

The Studio reads a system's tools again when somebody presses **Check now** or **Check all now**, and compares every name, description and input with what was approved.

| What it finds | On your Azure gateway | Everywhere else |
| --- | --- | --- |
| A tool changed | On hold until somebody decides | Copilot already uses the new version |
| A tool is new | Off, and waiting for a decision | Copilot can already use it |
| The change was taken back | In use again | Nothing to decide |

If somebody refuses a tool that other connections have too, the same press can refuse it there as well.

**Whether a tool changes data** is up to the system: what it says about a tool is the minimum, and people can only be stricter. If it says nothing, the Studio judges by the tool's name, and shows the approver when somebody disagreed.

## Following a call

Each connection has a **Route** view: a map of who owns which part, and what happens in plain words.

![The route to a private system: only the gateway gets in, and everybody else can't even find it](images/route.png)

There is a numbered stop wherever a call can be seen. Choose one to see the request itself, with its addresses, every header, the certificate and the rules that were applied. Each stop says who recorded that, or why nobody can see it.

![Stop 3 on the same route: the request as the system received it, with every header](images/route-headers.png)

- **Azure AI Gateway doesn't log headers.** So for Copilot's own calls, they are visible one stop later, where the system receives the gateway's request.
- **API Management can record a single call at both ends.** The Studio asks for that when it sends a call itself.
- **Your own system can take part** by sending OpenTelemetry traces to the same Log Analytics workspace, with `server.address`, `http.request.header.*` and `mcp.method.name`.
- **Tokens, keys and cookies are never shown or stored,** only their kind and length.

## Records of a call

| | The gateway's log | The system's own record | Purview's audit log |
| --- | --- | --- | --- |
| **Where** | `OTelSpans` in Log Analytics | The same table | Event `ExecuteToolByGateway` |
| **Appears after** | About 10 seconds | About 5 seconds | 15 to 40 minutes |
| **Records** | Every request, refused ones too | Every request that arrives | Every call at Microsoft's gateway, and every checked call at an Azure AI Gateway |
| **Who** | Person and program | Person and program | Person and program |
| **What was sent and came back** | Never | Never | Never |

Purview also has a record of each answer that Copilot gives, on every path, with the names of the tools that it used.

To count calls in `OTelSpans`, count request spans, not traces: a program can put many calls into one trace.

```text
POST /default/toolservers/contoso-hr-and-crm/mcp   the request: who, which program, HTTP status
├─ inbound                                         the rules, each with the tool that was asked for
└─ backend
   └─ tools/call get_leave_balance                 the run: tool and error
      ├─ tool threat protection pre                the check before, with its verdict
      ├─ tools/call get_leave_balance              the system
      └─ tool threat protection post               the check after, with its verdict
```

## Workspaces

A workspace is one demo: a name, a story, things to ask, and the connections and plugins that it needs. It's a selection, not a copy. Gateways, networks and demo systems exist once, for all workspaces.

- **Creating one** looks for what is there first. Only what's missing is made, on the path that you choose.
- **What you make while you are in a workspace** belongs to it.
- **Removing one** can also remove what was made for it. Whatever another workspace or plugin still uses stays.
- **A workspace never decides who may do what.** It only changes what you see.

## Demo systems

17 well-known business systems, each with its own tools, rules and made-up records: 281 tools, of which 110 change data.

| Kind of work | Demo systems |
| --- | --- |
| People and HR | Workday, SAP SuccessFactors, BambooHR |
| Finance and ERP | SAP S/4HANA, Oracle NetSuite, SAP Concur, Coupa, QuickBooks Online |
| Sales and marketing | Salesforce, HubSpot |
| Service and support | ServiceNow, Zendesk |
| Projects and teamwork | monday.com, Jira, Asana |
| Documents and agreements | Docusign |
| Commerce and logistics | Shopify |

- **They tell one story.** The same people, customers and products appear in all of them.
- **Whoever signs in has something to do.** The person plays Contoso's Director of Workplace Products, with open approvals, tasks and a team.
- **Everyone in the tenant shares the records.** **Start again** puts them back.
- **Dates are always fresh.** They count from today, until somebody changes a record.
- **Tool names follow the supplier's own MCP server or API,** where that is public. Limits, some statuses and all records are invented. Nobody's logo or artwork is used.
- **They run in two small apps,** one public and one private. So one more demo takes seconds and costs nothing.

## How a plugin is made

The Studio describes the plugin and puts a job in line. The setup window on your PC picks it up and has [WIQD](https://microsoft.github.io/wiqd/) create the project, add skills and connections, check it, set up sign-in, deploy it and share it. The Studio shows each step.

- **A new plugin is shared with you alone,** until you choose people, groups or everybody.
- **The client secret for Copilot** is made on your PC and handed to Microsoft 365. It lasts 180 days, and is renewed when a plugin is deployed within 30 days of the end.
- **WIQD shares with people, not groups.** The Studio shares with everyone who is in the group at that moment, up to 200 people. Deploy again when the group changes.

## Known limits

| Limit | What it means for you |
| --- | --- |
| Azure AI Gateway passes on a tool's name, description and inputs, and nothing else | Interactive views don't open through it. The Studio keeps its own record of which tools change data |
| A change takes 2 to 15 seconds to reach every part of the gateway | The Studio says "done" only after that |
| New access takes up to 12 seconds. Somebody who tries earlier may be refused for about a minute | The Studio waits before it tries a new connection. If a colleague is refused right after you gave them access, they try again a minute later |
| After three failed calls in about a minute, the gateway refuses a connection for a minute | Let your MCP server answer "nothing found" as a normal result, and keep errors for real failures |
| In our test, blocking a whole system at Microsoft's gateway had no effect within 20 minutes | Block its tools one by one. That took about eight minutes |
| An Azure AI Gateway can't sign in to every supplier. That is true of 17 of the 74 REST APIs in the list | The list says why, and leads to the supplier's MCP server if there is one |
| WIQD can't delete a connection at Microsoft's gateway | One that you remove stays in Agent 365, unused |
| Purview returns an audit search in no particular order | The Studio reads up to 5,000 records before it shows the list |

## What isn't proven

- **The plugins in Copilot itself.** All of them were deployed and shared, and the connections answered questions when the Studio asked them. Only those at Microsoft's gateway can't be asked that way. But we have no record yet of a plugin from this Studio at work in Chat, Cowork, Autopilot or Code.
- **Connections that WIQD makes at Microsoft's gateway.** Systems that were registered in Agent 365 worked in Cowork. We haven't seen that yet for one that WIQD made.
- **A Defender rule that stops a call.**
- **REST APIs that need a sign-in, with a real account.** We handed all 57 descriptions to a real gateway, compared them with the suppliers' documentation, and tested where the key goes. The six APIs without a sign-in answered.
- **Reading a supplier's tools after a real sign-in.** Nine suppliers let the Studio in and showed their sign-in page. We have no accounts there.
