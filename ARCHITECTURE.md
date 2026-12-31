# Architecture

How Copilot Connector Studio works: what runs where, which way a call takes, how a plugin gets into Copilot, and where the limits are. As of December 30, 2026. Measurements come from a demo tenant.

What the Studio may do, which secrets it has and where data goes is on a page of its own: [Security and privacy](SECURITY.md).

**On this page:** [The parts](#the-parts) · [The way of a call](#the-way-of-a-call) · [How a plugin gets into Copilot](#how-a-plugin-gets-into-copilot) · [Network](#network) · [How your network reaches into Cowork](#how-your-network-reaches-into-cowork) · [Four ways to Microsoft](#four-ways-to-microsoft) · [What reaches the gateway](#what-reaches-the-gateway) · [What stops a call](#what-stops-a-call) · [When a supplier changes a tool](#when-a-supplier-changes-a-tool) · [How the Studio follows a question](#how-the-studio-follows-a-question) · [Who records what](#who-records-what) · [Demos](#demos) · [Known limits](#known-limits) · [What isn't proven](#what-isnt-proven)

## The parts

```mermaid
flowchart TB
    COPILOT["Copilot<br/>Chat, Cowork, Autopilot, Code"]
    subgraph azure["One resource group in your Azure"]
        GW["Azure AI Gateway<br/>registered in Agent 365"]
        APIM["API Management and Kong<br/>Agent 365 doesn't know them"]
        LITE["LiteLLM<br/>until you add it to Agent 365"]
        PRIV["Private systems<br/>without a public address"]
        STUDIO["The Studio"]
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

**The Studio itself is on none of these ways.** You could switch it off, and every plugin would still work. It publishes approved tools to the gateways, has plugins deployed, and shows what happens.

| Part | What it is | Runs as |
| --- | --- | --- |
| **The Studio** | A web app and its API in one container on Azure Container Apps. It also does all the longer work, such as deploying a plugin | A managed identity for its own data. For everything else, the person who is signed in |
| **Database** | Azure Cosmos DB, serverless: connections, approvals, plugins and history | |
| **Key vault** | One secret: the sign-in with which WIQD deploys | |
| **Azure AI Gateway** | One tool server for each connection on path 3 | Managed identities |
| **API Management**, in the Consumption tier | A gateway that Agent 365 doesn't know, for path 2 | A managed identity |
| **Kong and LiteLLM** | Two gateways of other vendors, both open source, as containers | They pass on the person's own sign-in |
| **Demo systems** | 17 systems and Contoso HR and CRM, in Python. Once on the internet, and once without a public address | A managed identity that may use one database, and may report to Purview |
| **Setup** | A page on your PC that creates all of this. Nothing of it runs afterwards | You |

The code is in TypeScript and Python. The infrastructure is in Bicep. [Work on the code](docs/development.md) says what is in which folder.

**An open page notices an update.** When setup has brought a newer version, each open page of the Studio reloads by itself, as soon as nothing in it is unsaved.

## The way of a call

This is path 3, where most happens. The other paths leave out some of it.

```mermaid
sequenceDiagram
    actor P as Person
    participant C as Copilot
    participant G as Azure AI Gateway
    participant E as Microsoft Entra
    participant D as Purview and Defender
    participant S as System

    P->>C: Asks a question
    C->>C: A rule in Purview, and checks of its own
    C->>G: Calls a tool, as the person
    G->>G: Approved? Allowed? Within the limit?
    G->>E: Exchanges the sign-in
    E-->>G: One for this system, same person
    G->>D: Checks what is sent
    G->>S: Calls the tool, as the person
    S-->>G: Answers
    G->>D: Checks what came back
    G-->>C: Passes the answer on
    C-->>P: Answers
```

| Path | What is different |
| --- | --- |
| **1. Direct** | Copilot calls the system. Nothing of yours is in between |
| **2. Your API gateway** | Your gateway checks and limits. Purview and Defender don't read the call |
| **3. Your API gateway, registered** | As in the picture |
| **4. Microsoft Agent 365 Gateway** | Microsoft calls the system. If the system is in Agent 365, its gateway checks and records each call. If WIQD connected it, the calls don't pass that gateway |
| **5. Microsoft Agent 365 Gateway, private** | The same, but the call starts inside your network |

API Management has no exchange of its own, so its policy asks Microsoft Entra for the second sign-in. A managed identity vouches for it, so there is no secret to keep.

Copilot reaches each system with the person's own account. So everybody connects theirs once, for every plugin and every system in it. Two plugins with the same system need it twice.

- **Copilot doesn't always say that this is missing.** On December 30, 2026, we asked about 16 plugins that weren't connected. For nine of them, Copilot asked for the sign-in. It left the others out, took another plugin, or gave up without an answer.
- **The Studio leads there first.** It opens Microsoft's own page for each connection, and remembers in your browser which ones you made.
- **Each question names the plugin and its skill:** "Use the count-working-days skill of the Working days (demo) plugin." Of eight wordings, this one worked best.

## How a plugin gets into Copilot

The Studio writes the project of the plugin: its manifest, its skills, its connections and its icons. Then it has [WIQD](https://microsoft.github.io/wiqd/), Microsoft's tool for plugins, do the rest. All of that runs in the Studio's own container.

```mermaid
flowchart LR
    A["Plugin in the Studio<br/>skills and approved connections"] --> B["Project for WIQD"]
    B --> C["WIQD checks it"]
    C --> D["WIQD registers<br/>the sign-ins"]
    D --> E["WIQD deploys it"]
    E --> F["WIQD shares it"]
    F --> G["People switch it on<br/>in Copilot"]
```

- **WIQD has a sign-in of its own.** Microsoft offers no way to deploy a plugin in the name of whoever uses the Studio. So an administrator gives the Studio a sign-in for WIQD, about every three months.
- **Everything else happens in the name of the person:** apps in Entra, servers in Agent 365, connectors in Power Platform. The Studio exchanges the person's own sign-in for that.
- **Work waits in line.** One plugin at a time gets deployed, and next to it one system registered. It goes on when somebody closes the browser. If the container restarts in the middle, the job ends after three minutes, and somebody can start it again.
- **A new plugin is shared with you alone,** until you choose people, groups or everybody. WIQD shares with people, not groups. So the Studio shares with everyone who is in the group at that moment, up to 200 people. Deploy again when the group changes.
- **Copilot finds the tools by itself.** The plugin names the address of each connection, and Copilot asks there what it offers.

## Network

| Subnet | Range | Used by |
| --- | --- | --- |
| `snet-apps` | 10.50.0.0/26 | The Studio and the public demo systems |
| `snet-private` | 10.50.1.0/26 | The private copies, which have no public address |
| `snet-gateway` | 10.50.2.0/24 | Everything that the Azure AI Gateway calls |
| `snet-endpoints` | 10.50.3.0/27 | The private connections to the database and the key vault |

Neither the database nor the key vault has a public address. Every call of the Azure AI Gateway leaves through `snet-gateway`, so that is the place for a firewall or a fixed outbound address. Setup adds neither, to keep a demo cheap. The gateway's link to a virtual network is still a preview. The free tier of API Management can't join a network at all, so it reaches only systems on the internet.

[Which addresses Copilot's calls come from](SECURITY.md#let-in-only-copilot) is on the page about security.

## How your network reaches into Cowork

This is path 5, **Microsoft Agent 365 Gateway, private**. The system has no public address, and neither does anything in front of it. Path 3 can hide a system too, but there the gateway itself still has an address on the internet:

| | 3. Your API gateway, registered | 5. Microsoft Agent 365 Gateway, private |
| --- | --- | --- |
| **A call starts in** | Your Azure AI Gateway | Microsoft's environment for Cowork, which is joined to your network |
| **It reaches the system from** | `snet-gateway` | A subnet that you lend to Microsoft |
| **What still faces the internet** | The gateway's address | Nothing of yours |
| **Tools that Copilot can reach** | Only the approved ones | Every tool that the system offers |
| **Limit, pause, and one address for other AI tools** | Yes | No |
| **Status** | Preview | Preview |

Use your own gateway, unless not even that may face the internet.

![Path 5 in the Studio: the fence of your network reaches up into Microsoft 365, around Cowork's environment](docs/images/route-private.png)

**The subnet makes the difference.** Power Platform runs Cowork's connections in an environment that Microsoft manages. [Subnet delegation](https://learn.microsoft.com/en-us/azure/virtual-network/subnet-delegation-overview) gives Microsoft one subnet of your network, and a policy joins the environment to it. From then on, Microsoft's containers get an address there, and calls start inside your network.

```mermaid
flowchart TB
    subgraph m365["Microsoft 365"]
        direction LR
        CW["Copilot"] --> ENV["Cowork's environment, which Microsoft runs"]
    end
    subgraph yours["Your private network"]
        direction LR
        SUB["Delegated subnet"] -- "port 443 only" --> SYS["Contoso HR and CRM, without a public address"]
    end
    m365 == "An enterprise policy joins them, so the call starts in your subnet" ==> yours
```

A private connection from Copilot to a system on Azure is in preview. **It takes a module from Microsoft** that joins Cowork's environment, and that isn't published yet. [The `vendor` folder](vendor/README.md) says how to get it and where to put it. Without it, setup leaves this option out, and everything else works.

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
- **To see it work,** open the connection **Contoso HR and CRM (private, via Microsoft)**, and press **Test the way in**. Microsoft's network test then runs from your subnet. Or ask Copilot something under **Show**: the map has the address in your subnet that the call came from.

## Four ways to Microsoft

On paths 4 and 5, Microsoft calls the system. There are four ways to get a system there, and they differ more than the paths do.

| | Connected with WIQD | Registered | Built | Ready-made |
| --- | --- | --- | --- | --- |
| **What it is** | A connection in the environment that Microsoft runs for Cowork | An MCP server of yours, with an address in Agent 365 | A new server from connectors, Microsoft Graph, Dataverse and REST APIs, without code | Microsoft's own server for a connector |
| **Each call passes** | Microsoft's connector service | The Agent 365 Gateway | The Agent 365 Gateway | The Agent 365 Gateway |
| **What it takes** | A minute. Nobody is asked | Some minutes, and an administrator who approves it | A minute, and an administrator's consent | Nothing |
| **Purview records each call** | No | Yes | Yes | Yes |
| **Defender checks each call** | No | Yes | Yes | Microsoft doesn't say |
| **Your data policies of Power Platform apply** | No | We haven't tested it | Yes | No |
| **In the standard demo** | Microsoft Learn, ServiceNow, Azure prices. Private: Contoso HR and CRM, SAP SuccessFactors | Jira. Private: Oracle NetSuite | Customer visit helper | Working days |

**Two names that are easy to mix up:** Microsoft's documentation calls this gateway the *Agent 365 Tooling Gateway*. The page **Tools Gateway** in the admin center is for something else. There you register a gateway of your own, for path 3.

**Registering a system** is what Microsoft's own command does, `a365 develop-mcp register-external-mcp-server`. Most attempts fail, because one part of Agent 365 can't find yet what another part has just created. [It's a known problem](https://github.com/microsoft/Agent365-devTools/issues/544). So the Studio tries again every few seconds, each time with a new name, and clears away what the failed attempts left behind. In our tenant that took about two minutes. Then an administrator approves the system in the Microsoft 365 admin center, under **Agents**, **Tools**, **Requests**. Before that, nobody can use it.

**Building a server** goes through [Microsoft's own server for that](https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-management), in the default environment of Power Platform, in your name. The Studio agrees to what the new server needs, puts it on the allow list for connectors, and connects you to everything that wants no sign-in. The example in the standard demo looks up customers in Dataverse. If you have none, the Studio puts three made-up ones there.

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

**To register the gateway in Agent 365,** a Global Administrator agrees once, on the **Tools Gateway** page of the Microsoft 365 admin center. That covers every Azure AI Gateway in the tenant, and API Management in a v2 tier. The page **Systems**, **Gateways** shows how. The route of a call stays the same.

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

So by default, nobody can approve a tool that changes data where it can't be blocked. Demo systems are exempt, because nothing real can change. You decide about such rules under **Settings**, **Rules**.

## When a supplier changes a tool

The Studio reads a system's tools again when somebody presses **Check now** or **Look for changes now**, and compares every name, description and input with what was approved.

| What it finds | On your Azure gateway | Everywhere else |
| --- | --- | --- |
| A tool changed | On hold until somebody decides | Copilot already uses the new version |
| A tool is new | Off, and waiting for a decision | Copilot can already use it |
| The change was taken back | In use again | Nothing to decide |

If somebody refuses a tool that other connections have too, the same press can refuse it there as well.

**Whether a tool changes data** is up to the system: what it says about a tool is the minimum, and people can only be stricter. If it says nothing, the Studio judges by the tool's name, and shows the approver when somebody disagreed.

## How the Studio follows a question

The page **Show** puts together what six sources say about the same question:

| What you see | Where it comes from | After |
| --- | --- | --- |
| **The question, the tools that Copilot looked at, what it sent, what came back, the answer** | Copilot itself. The Studio asks it through [Work IQ](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/a2a/overview), in your name | Right away |
| **What your gateway did with the call** | The log of the Azure AI Gateway, `OTelSpans` in Log Analytics | About 10 seconds |
| **What arrived at the system, and from which address** | The system's own traces in the same workspace. The demo systems send them, and yours can too | About 5 seconds |
| **Whose address that is** | The lists that Microsoft publishes, read once a day | Right away |
| **What Microsoft Entra signed in** | Advanced hunting in Defender | About 2 minutes |
| **What Purview recorded** | The audit log, through Microsoft Graph | 10 to 90 minutes |

**Compare** adds two more: the list of plugins in the admin center, and Defender's inventory.

- **The Studio finds the call in the logs** by the connection, the tool and the time. No log knows the question.
- **Azure AI Gateway doesn't log headers.** They are visible one stop later, where the system receives the gateway's request.
- **API Management can record a single call at both ends.** The Studio asks for that when it sends a call itself.
- **Your own system can take part** by sending OpenTelemetry traces to the same Log Analytics workspace, with `server.address`, `http.request.header.*` and `mcp.method.name`.
- **Tokens, keys and cookies are never shown or stored,** only their kind and length.

## Who records what

| | Purview: the question | Purview: a call at a gateway | Purview: a call, reported by the system |
| --- | --- | --- | --- |
| **Activity in the audit log** | `CopilotInteraction` | `ExecuteToolByGateway` | `ConnectedAIAppInteraction` |
| **Who writes it** | Copilot | The Agent 365 Gateway, or an Azure AI Gateway for each check | The system itself |
| **On which path** | Every one | 3 with an Azure AI Gateway. 4 and 5, if the system is in Agent 365 | Every one, if the system does it. All demo systems do |
| **What is in it** | Who, when, which tools, which files, labels, whether there was a trick in it | Who, when, which tool of which server, and the error if there was one | Who, when, which tool, the address of the system, the address that the call came from, and the number of the trace |
| **What isn't** | The words. Those are in Purview's DSPM for AI, for people who may read them | What was sent and answered | What was sent and answered |

**Why the demo systems report by themselves:** on some routes, nobody in between leaves a record of the single call. A system knows best who asked for what. So the demo systems tell Purview about each call, with [Microsoft's own API for that](https://learn.microsoft.com/en-us/graph/api/activitiescontainer-post-contentactivities). It takes one permission, `ContentActivity.Write`, and costs nothing. In our tenant such a record arrived after 7 to 40 minutes. Your own system can do the same: [`purview.py`](demo-systems/src/contoso/purview.py) has all it takes.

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

## Demos

A workspace is one demo: a name, a story, things to ask, and the connections and plugins that it needs. It's a selection, not a copy. Gateways, networks and demo systems exist once, for all workspaces.

- **Creating one** looks for what is there first. Only what's missing is made, on the path that you choose.
- **What you connect goes into the workspace that you choose.** You can add it to others later.
- **Removing one** can also remove what was made for it. Whatever another workspace or plugin still uses stays.
- **A workspace never decides who may do what.** It only changes what you see.

### Demo systems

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
| In our test, blocking a whole system at the Agent 365 Gateway had no effect within 20 minutes | Block its tools one by one. That took about eight minutes |
| An Azure AI Gateway can't sign in to every supplier. That is true of 17 of the 74 REST APIs in the list | The list says why, and leads to the supplier's MCP server if there is one |
| Copilot can register itself at a supplier only if it gets a client secret there. 14 of the 118 MCP servers in the list that sign people in give none | Four of them take a key instead, and two an app that an administrator creates. The other eight can't be connected yet, and the list says so |
| WIQD can't delete a connection that it made | If path 5 is set up, the Studio deletes it through Power Platform. Otherwise it stays at Microsoft, unused. Either way, Microsoft keeps its name, so the next one gets a number behind it |
| A data policy of Power Platform can block a connector in a server that you build | The Studio says so. Whoever looks after Power Platform can allow it. Microsoft needs up to a day for such a change, mostly less than an hour |
| Agent 365 remembers a built server and its tools by their names, also after they were deleted | The Studio never uses the name of a server twice. A tool's name has to be unique in the environment, and the Studio says so when it isn't |
| Copilot often keeps an answer from Microsoft Learn to itself, although the call worked | No demo begins with such a question. Other systems weren't affected |
| When several systems of a plugin still wait for the person's account, Copilot mostly gives up without a word | The Studio says what is missing. Connect all of them first |
| LiteLLM opens a new session with the system for every call | An answer takes about a second longer |
| On path 5, calls can fail with HTTP 503 after a quiet time, until Microsoft has started its containers. That took up to two minutes | Try again. The example skill says so to Copilot too |
| Microsoft's network test for path 5 says "Subnet information not found" about one time in four, although the subnet is there | The Studio asks again, and believes it only after six in a row |
| Purview returns an audit search in no particular order | The Studio reads up to 5,000 records before it shows the list |

## What isn't proven

- **Deploying a plugin from the cloud.** In the same container as the Studio's, but on a PC, WIQD put together and checked four real plugins, in 25 to 42 seconds each. The upload comes after that. It needs WIQD's own sign-in, which only a person can make, and our Studio has none yet. The plugins in our tenant were uploaded with the same WIQD from a PC. The same is true of new connections that WIQD makes.
- **The same answers everywhere.** The Studio asks Copilot through Work IQ, and plugins of this Studio answered there. We haven't compared that with Chat, Cowork, Autopilot and Code.
- **The two demo systems that get registered in Agent 365,** because that takes an administrator's approval. Systems that we registered by hand in October work, in Cowork too.
- **Joining an environment to a new network with this setup.** Ours was joined in October, with the same module. We tested on its own that setup creates the networks and the policy.
- **A Defender rule that stops a call.**
- **REST APIs that need a sign-in, with a real account.** We handed all 57 descriptions to a real gateway, compared them with the suppliers' documentation, and tested where the key goes. The six APIs without a sign-in answered.
- **Reading a supplier's tools after a real sign-in.** Nine suppliers let the Studio in and showed their sign-in page. We have no accounts there.
