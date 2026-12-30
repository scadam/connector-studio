# How it works

What Copilot Connector Studio sets up, what it may do, and where its limits are. As of December 30, 2026. Measurements come from a demo tenant.

**On this page:** [What runs where](#what-runs-where) · [What it costs](#what-it-costs) · [Permissions](#permissions) · [Who a system sees](#who-a-system-sees) · [Network](#network) · [How your network reaches into Cowork](#how-your-network-reaches-into-cowork) · [Four ways to Microsoft](#four-ways-to-microsoft) · [People connect once for every plugin](#people-connect-once-for-every-plugin) · [What reaches the gateway](#what-reaches-the-gateway) · [What stops a call](#what-stops-a-call) · [When a supplier changes a tool](#when-a-supplier-changes-a-tool) · [Following a call](#following-a-call) · [Records of a call](#records-of-a-call) · [Workspaces](#workspaces) · [Demo systems](#demo-systems) · [How a plugin is made](#how-a-plugin-is-made) · [Known limits](#known-limits) · [What isn't proven](#what-isnt-proven)

## What runs where

```mermaid
flowchart TB
    COPILOT["Copilot<br/>Chat, Cowork, Autopilot, Code"]
    subgraph azure["One resource group in your Azure"]
        PRIV["Private systems<br/>without a public address"]
        GW["Azure AI Gateway<br/>registered in Agent 365"]
        APIM["API Management and Kong<br/>Agent 365 doesn't know them"]
        LITE["LiteLLM<br/>until you add it to Agent 365"]
    end
    ATG["Microsoft<br/>Agent 365, and Cowork's environment"]
    CHECK["Purview and Defender"]
    SYS["Systems on the internet<br/>demo systems, MCP servers, REST APIs"]

    COPILOT -- "path 3" --> GW
    COPILOT -- "path 2" --> APIM
    COPILOT -- "path 2 or 3" --> LITE
    COPILOT -- "paths 4 and 5" --> ATG
    COPILOT -- "path 1" --> SYS
    GW --> PRIV
    GW --> SYS
    APIM --> SYS
    LITE --> SYS
    ATG -- "path 5" ---> PRIV
    ATG -- "path 4" --> SYS
    GW -. "each call" .-> CHECK
    ATG -. "each call in Agent 365" .-> CHECK
```

The Studio itself is on none of these ways. It publishes approved tools to both of the Azure gateways, and the Start-Studio window on your PC deploys the plugins.

| Part | Runs as | Holds |
| --- | --- | --- |
| **The Studio**, a web app and its API on Azure Container Apps | A managed identity for its own data. For everything else, the person who is signed in | Connections, approvals, plugins and history. No secrets |
| **Start-Studio window**, with a page that only your PC can open | You | A sign-in for the Azure CLI of its own, apart from the one you normally use |
| **Azure AI Gateway** | Managed identities | A supplier's key, if a connection needs one |
| **API Management**, in the Consumption tier | The same managed identity | Nothing. It takes only systems with a work account or without a sign-in |
| **Kong and LiteLLM**, two gateways of other vendors, both open source | Two small apps. They hand on the person's own sign-in | Only the key with which LiteLLM lists its systems |
| **Demo systems**, and **Contoso HR and CRM** | A managed identity that may use one database | Made-up records |

The Studio's address is on the internet. Every request that returns data needs a signed-in person with one of its four roles: Viewer, Builder, Approver or Administrator. To let a colleague in, open **Enterprise applications** in the Microsoft Entra admin center, choose **Copilot Connector Studio**, and give them a role.

**An open page notices an update.** When setup has brought a newer version, each open page of the Studio reloads by itself, as soon as nothing in it is unsaved.

## What it costs

| What | A month |
| --- | --- |
| The Studio, the demo systems, database, network and call log | $60 |
| Azure AI Gateway | Free up to 10,000 requests, then $500 for each gateway |
| Option: Microsoft's gateway | Free |
| Option: API Management, for path 2 | Free up to 1 million calls |
| Option: Kong and LiteLLM | $25 |
| Option: Private system | $30 |
| Option: Microsoft's gateway, private | Free, apart from the data that moves between the networks |

These are list prices for East US 2 in December 2026. All gateways in a subscription share the free requests, and Azure starts to bill for more on January 1, 2027.

## Permissions

**Setup creates four sign-in apps** in Microsoft Entra:

| App | What it is for |
| --- | --- |
| Copilot Connector Studio | Signs people in to the Studio |
| Copilot Connector Studio gateway | Stands for both gateways, so that they can pass on who asked |
| Copilot Connector Studio connections | Signs people in when Copilot first uses a connection. It gets a client secret when a plugin is first deployed, and only Microsoft 365 keeps that |
| Contoso HR and CRM (demo system) | Stands for all demo systems |

**It agrees these permissions for everyone in the tenant.** All of them are delegated, so the Studio can never do more than the person who uses it.

| Service | Permissions |
| --- | --- |
| Azure Resource Manager | `user_impersonation` |
| Microsoft Graph | `User.Read`, `User.ReadBasic.All`, `GroupMember.Read.All`, `AuditLogsQuery.Read.All`, `ThreatHunting.Read.All`, `InformationProtectionPolicy.Read`, `CopilotPackages.Read.All` |
| Azure AI Gateway | `Data.All` |
| API Management | `Tools.Call` |
| The demo systems | `Tools.Access` |
| Agent 365, so that the Studio can build servers there | `McpServers.Management.All` |
| Work IQ, so that the Studio can ask Copilot | `WorkIQAgent.Ask` |
| Agent 365, for WIQD, with an option for Microsoft's gateway | `AgentTools.PublishMCPServer.All` |

**Each system in Agent 365 brings apps of its own.** A server that the Studio builds gets one, and may use exactly what its tools need, such as `Calendars.Read`. A system that the Studio registers gets four, two of them with a client secret for Agent 365.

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

API Management does the same, without the checks of Purview and Defender. It has no exchange of its own, so its policy asks Microsoft Entra for the second sign-in. A managed identity vouches for it, so there is no secret to keep.

For a system with an API key or an app of your own, a gateway uses one shared account. The Studio says so before anyone approves the connection.

**If each person signs in at the supplier,** as for most MCP servers, an Azure gateway can't pass that on yet. The Studio then advises the direct path or Microsoft's gateway. To show what such a system can do, it asks you to sign in once on the supplier's page, reads the list of tools, and forgets the sign-in.

## Network

| Subnet | Range | Used by |
| --- | --- | --- |
| `snet-apps` | 10.50.0.0/26 | The Studio and the public demo systems |
| `snet-private` | 10.50.1.0/26 | The private copies, which have no public address |
| `snet-gateway` | 10.50.2.0/24 | Everything that the Azure AI Gateway calls |
| `snet-endpoints` | 10.50.3.0/27 | The private connection to the database |

The database has no public address, and signing in to it with a key is switched off. Every call of the Azure AI Gateway leaves through `snet-gateway`, so that is the place for a firewall or a fixed outbound address. Setup adds neither, to keep a demo cheap. The gateway's link to a virtual network is still a preview. The free tier of API Management can't join a network at all, so it reaches only systems on the internet.

## How your network reaches into Cowork

This is path 5, **Microsoft's gateway, private**. The system has no public address, and neither does anything in front of it. Path 3 can hide a system too, but there the gateway itself still has an address on the internet:

| | 3. Your API gateway, registered | 5. Microsoft's gateway, private |
| --- | --- | --- |
| **A call starts in** | Your Azure AI Gateway | Microsoft's environment for Cowork, which is joined to your network |
| **It reaches the system from** | `snet-gateway` | A subnet that you lend to Microsoft |
| **What still faces the internet** | The gateway's address | Nothing of yours |
| **Tools that Copilot can reach** | Only the approved ones | Every tool that the system offers |
| **Limit, pause, and one address for other AI tools** | Yes | No |
| **Status** | Preview | Preview |

Use your own gateway, unless not even that may face the internet.

**The subnet makes the difference.** Power Platform runs Cowork's connections in an environment that Microsoft manages. [Subnet delegation](https://learn.microsoft.com/en-us/azure/virtual-network/subnet-delegation-overview) gives Microsoft one subnet of your network, and a policy joins the environment to it. From then on, Microsoft's containers get an address there, and calls start inside your network.

```mermaid
flowchart TB
    subgraph m365["Microsoft 365"]
        direction LR
        CW["Copilot"] --> ENV["Cowork's environment<br/>Microsoft runs it"]
    end
    subgraph yours["Your private network"]
        SUB["Delegated subnet<br/>one in each region of the pair"]
        RULES["Network rules<br/>TCP 443 to this system only"]
        SYS["Contoso HR and CRM<br/>10.50.1.0/26, no public address"]
        DNS["Private DNS zone"]
    end
    POLICY["Enterprise policy<br/>offers the subnet, and joins the environment to it"]
    NET["Internet"]

    ENV == "the call starts here" ==> SUB
    SUB -- "peering" --> RULES --> SYS
    DNS -. "knows the system's name" .-> SUB
    POLICY -.-> ENV
    POLICY -.-> SUB
    NET -. "doesn't know the name" .-x SYS
```

A private connection from Copilot to a system on Azure is in preview. **It takes a module from Microsoft** that joins Cowork's environment, and that isn't published yet. [The `vendor` folder](../vendor/README.md) says how to get it and where to put it. Without it, setup leaves this option out, and everything else works.

**With the option switched on,** setup does this, in this order:

1. It reads Cowork's environment: its region, and whether it is joined to a network already.
2. If it isn't, setup creates a network in each region of the environment's pair, a subnet of 256 addresses in each, delegated to Microsoft, and the policy. In the United States the pair is East US and West US.
3. It allows those subnets to reach the private system on port 443, and nothing else in the Studio's network.
4. It connects the networks, and links the private DNS zone, so that the system's name means something in both.
5. If the environment wasn't joined, it joins it. That applies to the whole tenant. Microsoft says that it can disrupt Cowork's connections for up to 30 minutes.
6. It has Microsoft's own network test look up the name, connect and check the certificate, from the delegated subnet.
7. WIQD creates the connection. That comes last on purpose, because connections that exist before the join never move into the network.

The standard demo also registers a private system in Agent 365. For that, setup joins the environment that Agent 365 uses to the same network.

**Good to know:**

- **An environment can be joined to one policy only.** If yours is joined already, setup uses that network. It adds connections to it and changes nothing else.
- **Every connection in that environment leaves through the subnet,** also those to public systems. Give the subnet a way out to the internet. The networks that setup makes have one.
- **Remove everything** disconnects the networks. It takes the environment out only if setup had joined it.
- **To see it work,** open **Contoso HR and CRM (private, via Microsoft)**, **Route**, and press **Test the way in**. Microsoft's network test then runs from your subnet, and the map shows its address there.

## Four ways to Microsoft

On paths 4 and 5, Microsoft calls the system. There are four ways to get a system there, and they differ more than the paths do.

| | Connected with WIQD | Registered | Built | Ready-made |
| --- | --- | --- | --- | --- |
| **What it is** | A connection in the environment that Microsoft runs for Cowork | An MCP server of yours, with an address in Agent 365 | A new server from connectors, Microsoft Graph, Dataverse and REST APIs, without code | Microsoft's own server for a connector |
| **What it takes** | A minute. Nobody is asked | Some minutes, and an administrator who approves it | A minute, and an administrator's consent | Nothing |
| **Purview records each call** | No | Yes | Yes | Yes |
| **Defender checks each call** | No | Yes | Yes | Microsoft doesn't say |
| **Your data policies of Power Platform apply** | No | We haven't tested it | Yes | No |
| **In the standard demo** | Microsoft Learn, ServiceNow, Azure prices. Private: Contoso HR and CRM, SAP SuccessFactors | Jira. Private: Oracle NetSuite | Customer visit helper | Working days |

**Registering a system** is what Microsoft's own command does, `a365 develop-mcp register-external-mcp-server`. Most attempts fail, because one part of Agent 365 can't find yet what another part has just created. [It's a known problem](https://github.com/microsoft/Agent365-devTools/issues/544). So the Studio tries again every few seconds, each time with a new name, and clears away what the failed attempts left behind. In our tenant that took about two minutes. Then an administrator approves the system in the Microsoft 365 admin center, under **Agents**, **Tools**, **Requests**. Before that, nobody can use it.

**Building a server** goes through [Microsoft's own server for that](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-management), in the default environment of Power Platform, in your name. The Studio agrees to what the new server needs, puts it on the allow list for connectors, and connects you to everything that wants no sign-in. The example in the standard demo looks up customers in Dataverse. If you have none, the Studio puts three made-up ones there.

## People connect once for every plugin

Copilot reaches each system with the person's own account. So everybody connects theirs once, for every plugin and every system in it. Two plugins with the same system need it twice.

- **Copilot rarely says that this is missing.** It leaves the plugin out, takes another one, or gives up without an answer. We asked 144 questions about eight plugins. The one that was connected was used in 17 of 18 tries, and the others never.
- **The Studio leads there first.** It opens Microsoft's own page for each connection, and remembers in your browser which ones you made.
- **Each question names the plugin and its skill:** "Use the count-working-days skill of the Working days (demo) plugin." Of eight wordings, this one worked best.

## What reaches the gateway

On an Azure AI Gateway, each connection becomes one tool server. This is an example, shortened. To see a real one, open a connection's **History** and choose **See what is created in Azure**.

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

**On API Management, the same decisions become a policy.** It has no list of allowed tools for an existing MCP server, so the policy that the Studio writes does it:

1. It checks the caller's sign-in, and that the person or one of their groups may use the connection.
2. It refuses a tool that nobody approved, and takes it off the list that Copilot gets.
3. It swaps the sign-in for one that the system accepts, still in the person's name.

**To register the gateway in Agent 365,** a Global Administrator agrees once, on the **Tools Gateway** page of the Microsoft 365 admin center. That covers every Azure AI Gateway in the tenant, and API Management in a v2 tier. The Studio's page **Choose**, **Your gateways** shows how. The route of a call stays the same.

**Why path 2 has a gateway of its own:** once somebody gave that consent, an Azure AI Gateway is always on path 3. The Consumption tier of API Management can't be registered. So it shows what you have, and what you miss, with a gateway that Agent 365 doesn't know.

## What stops a call

With an Azure AI Gateway, on path 2 or 3:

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

**API Management answers in its own words.** For a tool that nobody approved, that is an MCP error, `Unknown tool`. Somebody without access gets HTTP 403, and a call without a valid sign-in 401. The free tier has no limit on calls.

**Only an Azure gateway keeps to the Studio's list.** On the other paths, Copilot can reach every tool that the system offers, whatever was approved here. The Studio marks the others as **Still reachable**. If the system is registered in Agent 365, an administrator can block single tools in the admin center. Otherwise only the system itself stops a call.

So by default, nobody can approve a tool that changes data where it can't be blocked. Demo systems are exempt, because nothing real can change. You decide about such rules on the page **Govern**, **Rules**.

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
- **On path 5, there is a stop where the call enters your network.** It shows the address in the delegated subnet, the certificate, the policy and both subnets.
- **Your own system can take part** by sending OpenTelemetry traces to the same Log Analytics workspace, with `server.address`, `http.request.header.*` and `mcp.method.name`.
- **Tokens, keys and cookies are never shown or stored,** only their kind and length.

## Records of a call

| | The gateway's log | The system's own record | Purview's audit log |
| --- | --- | --- | --- |
| **Where** | `OTelSpans` in Log Analytics | The same table | Event `ExecuteToolByGateway` |
| **Appears after** | About 10 seconds | About 5 seconds | 10 to 50 minutes |
| **Records** | Every request, refused ones too | Every request that arrives | Every call to a system in Agent 365, and every checked call at an Azure AI Gateway. None for a connection that WIQD made |
| **Who** | Person and program | Person and program | Person and program |
| **What was sent and came back** | Never | Never | Never |

Purview also has a record of each answer that Copilot gives, on every path, with the names of the tools that it used.

**What was sent and what came back** is on the page **Show**, for the questions that you ask there. The Studio asks Copilot through [Work IQ](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/a2a/overview), in your name, and Copilot says which plugins it looked at, what it sent to a tool, and what the tool answered. The Studio keeps none of that.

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

The Studio describes the plugin and puts a job in line. The Start-Studio window on your PC picks it up and has [WIQD](https://microsoft.github.io/wiqd/) create the project, add skills and connections, check it, set up sign-in, deploy it and share it. The Studio shows each step.

- **A new plugin is shared with you alone,** until you choose people, groups or everybody.
- **The client secret for Copilot** is made on your PC and handed to Microsoft 365. It lasts 180 days, and is renewed when a plugin is deployed within 30 days of the end.
- **WIQD shares with people, not groups.** The Studio shares with everyone who is in the group at that moment, up to 200 people. Deploy again when the group changes.

## Known limits

| Limit | What it means for you |
| --- | --- |
| Azure AI Gateway passes on a tool's name, description and inputs, and nothing else | Interactive views don't open through it. The Studio keeps its own record of which tools change data |
| The free tier of API Management has no limit for each person, no private network, and no log of requests in Log Analytics | Demo systems write their own record, so the Studio still shows those calls, but none that the gateway refused. For the rest, choose a larger tier. This one can also send its requests to Application Insights, which setup doesn't do |
| Purview and Defender don't check calls on API Management | Path 3 with Azure AI Gateway has both checks |
| API Management learns a person's groups from their sign-in, and Microsoft Entra leaves them out for people in more than 200 groups | Give access to those people by name |
| On an API Management instance of your own, the Studio needs its managed identity | It says so before it publishes, and which one to add in the Azure portal |
| A change takes 2 to 15 seconds to reach every part of the gateway, and up to 48 seconds on a larger tier of API Management | The Studio says "done" only after that |
| New access takes up to 12 seconds. Somebody who tries earlier may be refused for about a minute | The Studio waits before it tries a new connection. If a colleague is refused right after you gave them access, they try again a minute later |
| After three failed calls in about a minute, the gateway refuses a connection for a minute | Let your MCP server answer "nothing found" as a normal result, and keep errors for real failures |
| In our test, blocking a whole system at Microsoft's gateway had no effect within 20 minutes | Block its tools one by one. That took about eight minutes |
| An Azure AI Gateway can't sign in to every supplier. That is true of 17 of the 74 REST APIs in the list | The list says why, and leads to the supplier's MCP server if there is one |
| WIQD can't delete a connection that it made | If path 5 is set up, the Studio deletes it through Power Platform. Otherwise it stays at Microsoft, unused. Either way, Microsoft keeps its name, so the next one gets a number behind it |
| A data policy of Power Platform can block a connector in a server that you build | The Studio says so. Whoever looks after Power Platform can allow it. Microsoft needs up to a day for such a change, mostly less than an hour |
| Agent 365 remembers a built server and its tools by their names, also after they were deleted | The Studio never uses the name of a server twice. A tool's name has to be unique in the environment, and the Studio says so when it isn't |
| Copilot often keeps an answer from Microsoft Learn to itself, although the call worked | No demo begins with such a question. Other systems weren't affected |
| When several systems of a plugin still wait for the person's account, Copilot mostly gives up without a word | The Studio says what is missing. Connect all of them first |
| LiteLLM opens a new session with the system for every call | An answer takes about a second longer |
| On path 5, calls fail with HTTP 503 after a quiet time, until Microsoft has started its containers. That took up to two minutes | Try again. The example skill says so to Copilot too |
| Microsoft's network test for path 5 says "Subnet information not found" about one time in four, although the subnet is there | The Studio asks again, and believes it only after six in a row |
| Purview returns an audit search in no particular order | The Studio reads up to 5,000 records before it shows the list |

## What isn't proven

- **The same answers everywhere.** The Studio asks Copilot through Work IQ, and plugins of this Studio answered there. We haven't compared that with Chat, Cowork, Autopilot and Code.
- **Connections that WIQD makes, in use by Copilot.** Everything else answered at least one question when the Studio asked. Nobody but Copilot can call a connection that WIQD made, and we haven't seen it do that yet. On path 5, a script called a system from inside Cowork's environment, and it answered.
- **The two demo systems that get registered in Agent 365,** because that takes an administrator's approval. Systems that we registered by hand in October work, in Cowork too.
- **Joining an environment to a new network with this setup.** Ours was joined in October, with the same module. We tested on its own that setup creates the networks and the policy.
- **A Defender rule that stops a call.**
- **REST APIs that need a sign-in, with a real account.** We handed all 57 descriptions to a real gateway, compared them with the suppliers' documentation, and tested where the key goes. The six APIs without a sign-in answered.
- **Reading a supplier's tools after a real sign-in.** Nine suppliers let the Studio in and showed their sign-in page. We have no accounts there.
