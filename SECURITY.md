# Security and privacy

What Copilot Connector Studio may do in your tenant, which secrets it has, where data goes, and how to let in only Copilot. As of December 30, 2026.

The Studio is a working example for demo and test tenants, not a product of Microsoft. [How it works](ARCHITECTURE.md) has the technical side.

**On this page:** [In short](#in-short) · [Permissions](#permissions) · [Secrets](#secrets) · [Where data goes](#where-data-goes) · [Who a system sees](#who-a-system-sees) · [How people sign in to a system](#how-people-sign-in-to-a-system) · [Let in only Copilot](#let-in-only-copilot) · [What protects the Studio](#what-protects-the-studio) · [Risks to know](#risks-to-know) · [Report a problem](#report-a-problem)

## In short

- **The Studio acts as the person who uses it.** It has no rights of its own in Microsoft 365, and nobody can do more with it than without it.
- **It holds one secret,** the sign-in with which WIQD deploys plugins. It is in a key vault without a public address.
- **It isn't on the way of a call.** Copilot never goes through the Studio. So it can't read, slow down or stop what people ask.
- **It keeps no questions and no answers.** What you ask under **Show** stays in your browser window.
- **You can take everything back.** One button in setup removes the plugins, the apps, the permissions and the resource group.

## Permissions

### The apps that setup creates

| App in Microsoft Entra | What it is for |
| --- | --- |
| **Copilot Connector Studio** | Signs people in to the Studio, which then acts as them |
| **Copilot Connector Studio gateway** | Stands for your gateways, so that they can pass on who asked |
| **Copilot Connector Studio connections** | Signs people in when Copilot first uses a connection |
| **Contoso HR and CRM (demo system)** | Stands for all demo systems |

Each system that you register or build in Agent 365 brings apps of its own. A server that the Studio builds gets one, with exactly what its tools need, such as `Calendars.Read`. A system that it registers gets four.

### What the Studio may do in the name of everyone who may use it

All of these are delegated. So they only work together with a person who is signed in, and never go beyond what this person may do.

| Service | Permission | Why |
| --- | --- | --- |
| Azure Resource Manager | `user_impersonation` | To publish at your gateways |
| Azure AI Gateway | `Data.All` | To read tools and test a call |
| API Management, demo systems | `Tools.Call`, `Tools.Access` | The same |
| Microsoft Graph | `User.Read`, `User.ReadBasic.All`, `GroupMember.Read.All` | To choose who gets a connection or a plugin |
| | `AuditLogsQuery.Read.All` | To show what Purview recorded |
| | `ThreatHunting.Read.All` | To show sign-ins and Defender's inventory |
| | `CopilotPackages.Read.All` | To show the plugins of the admin center |
| | `InformationProtectionPolicy.Read` | To offer your sensitivity labels |
| Work IQ | `WorkIQAgent.Ask` | To ask Copilot a question |
| Agent 365 | `McpServers.Management.All` | To build servers there |

### What it may do only for the person who ran setup

| Service | Permission | Why |
| --- | --- | --- |
| Microsoft Graph | `Application.ReadWrite.All`, `DelegatedPermissionGrant.ReadWrite.All` | To create the apps that a plugin or a server in Agent 365 needs, and to agree their permissions |
| Agent 365 | `AgentTools.PublishMCPServer.All`, `McpServersMetadata.Read.All` | To register systems |
| Power Apps, Power Platform, Dataverse | `User`, `EnvironmentManagement.Environments.Read`, `user_impersonation` | To build a server from connectors |

These are strong. So they are agreed for this one person, and for nobody else. Another administrator who wants to create plugins runs setup once.

### What works without a person

| Who | May do | Where |
| --- | --- | --- |
| The Studio's managed identity | Read and write its database, read and write one secret, read its logs | Your resource group |
| The demo systems' managed identity | Read and write their own database, and send reports to Purview (`ContentActivity.Write`). It can't read anything there | Your resource group, and Microsoft Graph |
| The gateway's managed identity | Vouch for the gateway's app | Microsoft Entra |
| WIQD, with the sign-in that you gave it | Deploy and share plugins as you | Microsoft 365 |

If you chose the option **Microsoft Agent 365 Gateway**, setup also lets **WIQD** create connections in Agent 365, `AgentTools.PublishMCPServer.All`, again only as the person who uses it.

## Secrets

| Secret | Where it is | How long |
| --- | --- | --- |
| **WIQD's sign-in** | Your key vault. The Studio's identity is the only one with a role there, although an owner of the subscription could give themselves one. The page never shows it again, and every access is logged | 90 days at most. It ends earlier when this person changes the password or an administrator ends the sessions |
| **Client secret of the app for connections** | Made when a plugin is deployed, handed to Microsoft 365, and kept nowhere else | 180 days. A later deployment renews it |
| **Client secrets for a system registered in Agent 365** | The same. Agent 365 keeps them | 180 days |
| **A supplier's API key or client secret** | You enter it when you publish. It goes to your gateway or to Microsoft, and the Studio forgets it | As long as the supplier says |
| **LiteLLM's key** | In the secrets of its container | Until you remove it |

Everything else works without secrets: the Studio, the gateways, the database and the demo systems use managed identities.

> **WIQD's sign-in is the most valuable thing here.** Whoever has it can deploy and share plugins as this administrator. Microsoft offers no weaker one for that yet. So use an account that exists for the demo tenant, and give the Studio a new sign-in only on the page **Settings**. To take it back, end this account's sessions in Microsoft Entra.

## Where data goes

The page **Guide**, **Privacy** in the Studio shows this next to the other choices.

| Who | Gets | Keeps |
| --- | --- | --- |
| **Copilot** | The question, the conversation, and what this person may see in Microsoft 365 | The question and the answer, encrypted, in your tenant, for as long as your retention policy says. [Neither one trains AI models](https://learn.microsoft.com/en-us/copilot/plan/microsoft-365-copilot-privacy) |
| **The gateway** | The call, the answer, and who asks | At the Agent 365 Gateway and at an Azure AI Gateway: who, which tool, when, and the result. Never what was sent or answered |
| **Defender and Purview** | What is sent and answered, on the paths where they read calls | That they looked, what they decided, and an alert if there was something |
| **The system** | What the tool asks for. Copilot fills it in from the question, the conversation, and what this person may see | Whatever its owner writes down. At a supplier, its own contract decides that, and not yours with Microsoft |
| **The Studio** | Your settings, and the questions that you ask there | Connections, approvals, plugins and history, in your own Azure |

**What the demo systems report to Purview:** who asked, which tool of which system, when, from which address, and whether it worked. Never what was asked or answered.

**What the Studio's logs have:** requests with their status and their time, for 30 days. The demo systems also log the headers of a call, so that **Show** can explain them. Tokens, keys and cookies are left out, only their kind and length is there.

**Where it is:** in the Azure region that you chose. Copilot's own data stays where your tenant's data is. In the European Union, Microsoft keeps Copilot inside the EU Data Boundary. A supplier's system isn't a part of that.

**Four things that keep data in:**

1. **Stop sensitive questions early.** With a rule in Purview, a question with a card number or a health record stops before any system hears of it.
2. **Connect only the tools that people need.** Copilot can only send what a tool asks for.
3. **Let people sign in as themselves.** Then the system shows them what they may see, and nothing else.
4. **Ask the supplier** where the data is, how long it stays, and whether it trains AI models there.

## Who a system sees

If a system accepts Microsoft Entra sign-in, it sees the person who asked, on every path. So its own permissions apply. An Azure gateway exchanges the sign-in for one that is made for this system and names the same person.

For a system with an API key or an app of its own, a gateway uses one shared account. The Studio says so before anybody approves the connection.

If each person signs in at the supplier, as for most MCP servers, an Azure gateway can't pass that on yet. The Studio then advises path 1 or path 4.

## How people sign in to a system

The system decides which of these it takes. **Guide**, **Sign-in** explains them one by one, and finds out what a server wants when you enter its address.

| | The system sees | You set up | You can control |
| --- | --- | --- | --- |
| **Microsoft Entra ID** | The person | An app for the system and one for the client, once | Everything that Entra has: Conditional Access, logs, access reviews |
| **OAuth, with an app that you register** | The person, at the supplier | An app at the supplier, with a secret that ends one day | The supplier's administrator sees this one app, and can switch it off |
| **OAuth, with dynamic client registration** | The person, at the supplier | Nothing, if the server can do it | Less: the app registers itself, so nobody approved it at the supplier before |
| **API key** | Whoever the key belongs to | A key that may do as little as possible | Your gateway's log has the person. The system has only the key |
| **No sign-in** | Nobody | Nothing | Only from where a call may come |

**Dynamic client registration** saves you the work of registering an app at every supplier. The server has to say where people sign in ([RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)), and that place has to have an address where an app can register itself ([RFC 8414](https://www.rfc-editor.org/rfc/rfc8414), `registration_endpoint`). [Copilot also needs a client secret from it](https://learn.microsoft.com/en-us/plugins/plugin-authentication-dynamic-client-registration), and not every supplier gives one. Microsoft Entra ID has no such address, so a server that uses Entra always needs an app that somebody registers.

On December 30, 2026, we asked every MCP server in the Studio's list that has a fixed address. This is what the 118 said that sign people in:

| Servers | What they offer | What that means |
| --- | --- | --- |
| **76** | Dynamic client registration, with a secret | Copilot registers itself. Nobody sets anything up |
| **26** | OAuth without dynamic client registration | Somebody registers an app at the supplier |
| **14** | Dynamic client registration, without a secret | Copilot can't use that yet. Some take a key or an app of yours instead |
| **2** | Microsoft Entra ID | Somebody registers an app in Entra |

The details of each system under **Systems** say which kind it is.

## Let in only Copilot

Microsoft publishes the addresses that Copilot's calls come from. A firewall can let in those and nobody else, on top of the sign-in.

| Calls from | Published as | Changes |
| --- | --- | --- |
| **Copilot Chat** | [A list of single addresses](https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors/federated-connectors-network-requirements), with a shorter one for the European Union | Announced seven days before |
| **Copilot Cowork** | [The service tag](https://learn.microsoft.com/en-us/copilot/cowork/cowork-network-endpoints) `PowerPlatformInfra` | Every week. A rule that names the tag follows by itself |

**Guide**, **Network** has both lists as they are today, and turns them into a rule for API Management, Kong, Azure Container Apps or a network security group. **Show** marks the address of a call, if it is on one of the lists.

- **They never replace the sign-in.** These addresses are the same for every customer of Microsoft.
- **With your own gateway,** let the gateway accept only these addresses, and the system accept only the gateway.
- **On path 5,** nothing has to be let in from outside. The call comes from an address in your own network.

## What protects the Studio

- **Its address is on the internet,** and every request that returns data needs a signed-in person with one of four roles: Viewer, Builder, Approver or Administrator. People get a role in Microsoft Entra, under **Enterprise applications**.
- **Conditional Access applies to it,** as to any other app in your tenant.
- **Nobody approves their own connection,** apart from demos. An administrator can change that rule under **Settings**, **Rules**, and the history shows it.
- **The database and the key vault have no public address,** and signing in to the database with a key is switched off.
- **Its container has no shell and no package manager,** and doesn't run as root. WIQD runs in it with an empty folder and its own sign-in, so it can't use the Studio's identity.
- **The packages it runs with have fixed versions.** Setup needs none at all on your PC. It uses only what comes with Node.js.
- **Setup's page exists only on your PC,** for as long as its window is open, and wants a secret that only this window knows.

## Risks to know

| Risk | What to do |
| --- | --- |
| Setup agrees permissions for a whole tenant | Use a demo or test tenant |
| WIQD is for developing and testing. [Its terms](https://aka.ms/wiqd/eula) don't allow a live environment without another agreement with Microsoft, and it may process data outside your region | The same. Before you use any of this for real work, talk to Microsoft |
| Whoever takes over the Studio's container could deploy plugins with WIQD's sign-in | Keep the Studio up to date, let in few people, and remove it when you don't need it |
| On paths 1, 4 and 5, Copilot can reach every tool of a system, whatever was approved in the Studio | The Studio marks those as **Still reachable**. For systems that change data, use your own gateway or register them in Agent 365 |
| A supplier can change what a tool does after you approved it | An Azure gateway holds the changed tool back. Elsewhere, **Look for changes now** finds it |
| A system can hide instructions for Copilot in its answers | Copilot looks for that, and on the paths where Defender reads calls, Defender does too |
| The demo systems are open for everyone in the tenant | All of their records are made up |

## Report a problem

Found a weakness in the code? Please don't describe it in public. [Open an issue](https://github.com/scadam/connector-studio/issues) that says only that you found one, and we agree on a private way. Leave out names, addresses and IDs from your tenant.

This is an example without support, so there is no promise of when it gets fixed. For problems in Microsoft's own products, use the [Microsoft Security Response Center](https://msrc.microsoft.com/report).
