# Copilot Connector Studio

**Connect Microsoft 365 Copilot to your business systems, and see what that means for observability, security, governance and privacy.**

![The home page: find a system, open or create a workspace, and see how one plugin connects Copilot to every system on one of five paths](docs/images/home.png)

There are five paths from Copilot to a system, and 12 ways to take them. They differ in what you can see, what you can stop, and who decides. The Studio lets you connect systems on each of them, in your own demo tenant. Then it shows you the difference with real questions, and with what Purview, Defender and the admin center really have about them.

It's for customers and for Microsoft's solution engineers who want to get from *"Can Copilot use our system?"* to a decision, and to a working connection.

| Start here | |
| --- | --- |
| **[See what it does](https://scott-adams.ai/connector-studio/)** | One page with pictures, where you follow a question on each of the five paths |
| **[Set it up](SETUP.md)** | Step by step, from the code to the running standard demo. An hour, most of it waiting |
| **[Show a demo](DEMO.md)** | A simple script for ten minutes |
| **[Architecture](ARCHITECTURE.md)** | What runs where, which way a call takes, and known limits |
| **[Security and privacy](SECURITY.md)** | Permissions, secrets, where data goes, sign-in, and the addresses that Copilot calls from |

## What you do with it

**1. Choose a system.** Type its name on the home page, and you see every way to it. The Studio knows 171 MCP servers, 74 REST APIs and all 1,647 connectors of Power Platform, and says what each one needs and what stops it. You can also connect your own system by its address, or your gateway, which brings many at once.

![ServiceNow, with four ways to connect it: what each one takes, and the workspace that it goes into](docs/images/find.png)

**2. Connect it.** Five short steps: the path, the sign-in, the people, the tools, and an approval. The Studio advises a path, and says what each one gives you.

**3. Put it in a plugin.** A plugin has connections, and skills that tell Copilot how you work. Microsoft's own tool, WIQD, deploys it. People then use it in Chat, Cowork, Autopilot and Code.

**4. See it work.** Ask Copilot, and follow the question to the system and back. Every number opens what happened there: what was sent, who the system saw, from which address the call came, and where Microsoft's portals show it.

![Show: a question on its way to the system and back. At the fourth stop, the gateway checked who asks, and Purview and Defender read the call](docs/images/show.png)

**Compare** puts all your connections next to each other, with what each portal has about them.

![Compare: for each connection, what the admin center, Purview and Defender have about it, and who the system sees](docs/images/compare.png)

**Workspaces** keep a demo together: its systems, its plugins and what to ask. Seven are ready-made, each with a story to tell, and you can make your own. When you connect a system, you choose which workspace it goes into.

**The Guide** answers what comes before a decision: which way fits best, what it takes, how people sign in, which addresses to let in, where data goes, and what each role in the room asks.

![The Guide: say what matters to you, and the way that fits best comes first](docs/images/guide.png)

## The five paths

| | What happens | You set up | Status |
| --- | --- | --- | --- |
| **1. Direct** | Copilot calls the MCP server itself | Nothing | Released |
| **2. Your API gateway** | Each call stops at a gateway that you run: Azure, AWS, Apigee, Kong or another. Agent 365 doesn't know it | A gateway | Released |
| **3. Your API gateway, registered** | The same, and Agent 365 knows your gateway | A gateway, and one consent | Preview |
| **4. Microsoft Agent 365 Gateway** | Microsoft calls the system for Copilot | Nothing in Azure | Preview |
| **5. Microsoft Agent 365 Gateway, private** | The same, from an address in your own network. Nothing of yours faces the internet | A subnet that you lend to Microsoft | Preview |

And this is what each one gives you at best:

| | Purview | Defender | Admin center | The system sees calls from |
| --- | --- | --- | --- | --- |
| **1. Direct** | Every question | Every plugin | Block the plugin | Addresses that Microsoft publishes |
| **2. Your API gateway** | Every question | Every plugin | Block the plugin | Your gateway |
| **3. Your API gateway, registered** | Every question and every call | Every plugin, and reads every call | Block a system or a single tool | Your gateway |
| **4. Microsoft Agent 365 Gateway** | Every question and every call | Every plugin, and reads every call | Approve a system first, and block single tools | Microsoft |
| **5. Microsoft Agent 365 Gateway, private** | As on path 4 | As on path 4 | As on path 4 | Your own private network |

**It depends on how you take a path.** On paths 4 and 5, WIQD connects a system in a minute and nobody is asked. But then the calls go through Microsoft's connector service and not through the gateway, so no single call is recorded or read. For that, register the system in Agent 365. **Guide**, **Options** has all 12 ways, each with a live example in the standard demo.

![Path 5: your network reaches into the environment that Microsoft runs for Cowork, so a call starts inside your fence](docs/images/route-private.png)

**A few words you will meet:** an *MCP server* is how a system offers its functions to an AI, and each function is a *tool*. An *API gateway* stands in front of systems, and can check, limit and record every call. *Agent 365* is where administrators see and control AI agents and the tools that they use. It has a gateway of its own, and Microsoft's documentation calls that the *Agent 365 Tooling Gateway*.

## Can Copilot use every connector of Power Platform?

No, but 1,328 of 1,647. For 174 of them, Microsoft has a plugin that is ready to use, and for 49 a ready-made server. With 1,105 more, you build a small server in the Studio, without code.

They don't all sign in the same way. With four in ten, each person uses an account of their own. Half of them take only a key or an app, so the system can't tell people apart. **Systems**, **Connectors** says it for each one.

## Good to know

- **Use a demo or test tenant.** Setup agrees permissions for the whole tenant. [Here is the list](SECURITY.md#permissions). And WIQD, which deploys the plugins, is for tests and demos too.
- **It costs about $135 a month** while everything runs. You can leave parts out, and one button removes it all.
- **It's an example, not a Microsoft product,** and not part of Microsoft Copilot Studio. It comes without support and can change at any time.
- **Nothing runs on your PC.** You need one to set it up, and to update or remove it.
- **The 17 demo systems aren't the real ones.** They look and work like Workday, SAP S/4HANA, ServiceNow and others, with made-up records. They have no link to the companies whose names they carry. All product names belong to their owners.

[Work on the code](docs/development.md) · [Report a problem](https://github.com/scadam/connector-studio/issues) · [MIT license](LICENSE)
