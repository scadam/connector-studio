# Copilot Connector Studio

**Connect Microsoft 365 Copilot to your business systems, and show what you can observe, secure and govern on the way.**

You choose a system, choose one of [five paths](#the-five-paths) to it, and approve what Copilot may do there. The Studio makes a plugin from that, and people use it in Chat, Cowork, Autopilot and Code.

![The Studio's home page: one plugin connects the four parts of Copilot to every system, on one of five paths](docs/images/home.png)

- **Try it without an account.** Everything works with made-up data, on your own PC.
- **Show a demo right away.** 17 demo systems look and work like Workday, SAP S/4HANA, ServiceNow, Salesforce and others. Seven ready-made stories bring them together.
- **Follow a question.** Ask Copilot something real, and see every stop from the person to the system and back. At each stop, the Studio says what Purview, Defender, Entra and Agent 365 do there.
- **Find what fits.** Say what matters to you, and the Studio picks the best of 12 ways to connect. Each one has a live example.

It's a working example, not a Microsoft product, and not part of Microsoft Copilot Studio. [Good to know](#good-to-know) says what that means.

**On this page:** [Look around first](#look-around-first) · [Set it up in your tenant](#set-it-up-in-your-tenant) · [Get ready](#get-ready) · [Show your first demo](#show-your-first-demo) · [Show what happens](#show-what-happens) · [Connect a real system](#connect-a-real-system) · [The five paths](#the-five-paths) · [If something doesn't work](#if-something-doesnt-work) · [Change or remove it](#change-or-remove-it) · [Good to know](#good-to-know)

## Look around first

You need no account, and nothing is created anywhere. It takes about five minutes.

1. **Get the code.** [Download it](https://github.com/scadam/connector-studio/archive/refs/heads/main.zip) and unpack the ZIP file.
2. **Start it.** Open `Start-Studio.cmd` in the unpacked folder. On a Mac or on Linux, run `./start-studio.sh` there.
3. **Press "Look around first"** on the page that opens in your browser.

> **Windows warns you?** Choose **More info**, then **Run anyway**. The start file is plain text, so you can read it first.
>
> **It asks for Node.js?** On Windows, say yes. On a Mac or on Linux, get it from [nodejs.org](https://nodejs.org). Then start the file again.

**Your first two minutes:**

- Go to **Show**, choose one of the questions, and press **Ask Copilot**. Then press each stop, from **The person** to **The answer**.
- Go to **Systems**, **Demo systems**, **SAP S/4HANA**, and press **Look inside**. Then press the question **Release the purchase order for the Room Bar 2 housings**. The order changes, just as it would if you asked Copilot.

![The SAP S/4HANA demo right after somebody released a purchase order. The change lights up](docs/images/demo.png)

## Set it up in your tenant

You need:

- [ ] a **demo or test tenant** where you are a **Global Administrator**
- [ ] an **Azure subscription** in that tenant where you have the **Owner** role
- [ ] a **Microsoft 365 Copilot license**, if you want to use the plugins in Copilot
- [ ] **40 minutes**. You press a few buttons, and then it works by itself
- [ ] about **$115 a month** for as long as it runs. Without the private system and the two extra gateways, it's $60

Then:

1. **Start it** as before, with `Start-Studio.cmd` or `./start-studio.sh`.
2. **Get ready.** The page installs two tools if you don't have them: the Azure CLI, and [WIQD](https://microsoft.github.io/wiqd/), Microsoft's tool for plugins.
3. **Sign in** to both with your administrator account.
4. **Choose** what to create. If you aren't sure, leave it as it is. **What changes in my tenant** has the details.
5. **Press "Set up everything".** The page shows each part as it finishes. At the end, press **Open the Studio**.

![The setup page: choose a subscription, a region and the options, see the price, and press Set up everything](docs/images/setup.png)

> **Keep the Start-Studio window open while you make plugins.** That is the window that opened when you started the file. It uploads plugins to Copilot, with your own sign-in. If you closed it, start the same file again. Wherever the Studio needs it, **How to open it** shows the way.

## Get ready

Two things only you can do. Both are in the Studio under **Show**, **Get ready**.

1. **Connect your account.** Press **Connect them all**. The same button takes you from one plugin to the next, a few seconds for each. Copilot wants this once for every plugin. Until then, it leaves the plugin out, and doesn't say so.
2. **Approve what waits.** The standard demo registers Jira in Agent 365, and with path 5 also Oracle NetSuite. An administrator has to agree. Press **How to** next to them, and follow the steps.

Then press **Try them all**. Every plugin gets a question, and you see which ones work. Do that again shortly before others watch.

**Your tenant**, on the same page, shows what else makes a good demo, such as a rule in Purview that stops card numbers.

![The page Get ready: every plugin, whether it works, and one button to connect them all](docs/images/ready.png)

## Show your first demo

Setup creates the **standard demo** for you. For another story:

1. On the Studio's home page, press **Choose a demo**.
2. Pick a story, such as **An invoice is stuck**, and press **Create**. It's ready after two or three minutes.
3. Press **Get ready**, and connect your account as above.
4. Ask the questions that the Studio shows, from the first to the last. The sparkle next to a question asks it right there. Or press **Open Copilot** and ask in Copilot itself.

![The story "An invoice is stuck": what to ask Copilot, and the three systems that the answers come from](docs/images/story.png)

| Story | It connects | The first question |
| --- | --- | --- |
| **Standard demo** | Up to 20 connections, so that every option has an example | Compare the connections. Who did each system see? |
| **A new colleague starts** | Workday, ServiceNow, Docusign, Coupa | Is everything ready for Maya's first day? |
| **An invoice is stuck** | SAP S/4HANA, Coupa, Docusign | Why isn't this invoice paid, and should we pay it? |
| **Before the customer call** | Salesforce, Zendesk, Jira, Docusign | What do I need to know before I call Graham? |
| **A product goes on sale** | monday.com, Jira, Coupa, SAP S/4HANA | Can it still go on sale on time? |
| **An office moves** | Asana, ServiceNow, Coupa, Docusign | Is the move on track? |
| **A small company's day** | Shopify, QuickBooks Online, HubSpot, BambooHR | What needs my attention today? |

Each story is a **workspace** that shows only its own systems, plugins and questions. Workspaces share what they have in common, so nothing is ever set up twice. **New workspace** makes one of your own.

## Show what happens

This is for the people who ask about risk: security, compliance, IT, and whoever decides.

1. Open **Show**, choose a plugin, and pick one of its questions.
2. Press **Ask Copilot**. The question goes to your real Copilot. Most answers take 10 to 40 seconds.
3. Press a stop: **The person**, **The question**, **Copilot**, **The call**, **The system** or **The answer**. On the left is what happened there, what was sent and what came back. On the right is what you can observe, secure and govern at that stop. Choose one to see it, and to open the right place in Purview, Defender, Entra or the admin center. **Not here** marks what doesn't work for this system, and says why.

![One question, followed through six stops: the call to the system, what was sent and what came back, and what Microsoft lets you observe, secure and govern there](docs/images/show.png)

- **With a card number** shows that Purview stops a question before any tool gets it. **With a trick** shows how Copilot treats hidden instructions.
- **Who is in the room?** has what six roles usually ask, with an answer and something to show for each.
- **Observe**, **Secure** and **Govern** have a page each, with everything there is and the paths on which it works.

> **Purview takes its time.** Its records arrive 10 to 50 minutes after a question. If you want to show them, ask a few questions an hour before.

## Connect a real system

1. Open **Systems**, and pick one of 171 MCP servers, 74 REST APIs or 1,647 connectors of Power Platform. The Studio knows their addresses. If a part is yours alone, such as your company's name, it asks for that part and tells you where to find it.
2. Read what it needs: nothing, a user account, a key, or an administrator who sets it up once. Some can't be connected yet, and the list says why.
3. Press **Connect it**. Five short steps take you from there to an approved connection.

**To try that right away,** pick **U.S. Treasury Fiscal Data** under **REST APIs**. It needs no sign-in, and its tools are ready when you arrive.

Your system isn't in the list? Press **Connect** and enter its address.

**Can Copilot use every connector of Power Platform?** No, but 1,328 of 1,647. For 174 of them, Microsoft has a plugin that is ready to use, and for 49 a ready-made server. With 1,105 more, you build a small server in the Studio, without code. They don't all sign in the same way: with four in ten, each person uses an account of their own. Half of them take only a key or an app, so the system can't tell people apart. **Systems**, **Connectors** says it for each one.

## The five paths

A path is what stands between Copilot and a system. In general, more control takes more setup.

- An **MCP server** is how a system offers its functions to an AI such as Copilot. Each function is a **tool**.
- An **API gateway** stands in front of systems. It can check, limit and record every call.
- **Agent 365** is where Microsoft 365 administrators see and control AI agents, and the tools that agents use.

| | What happens | You set up | In December 2026 |
| --- | --- | --- | --- |
| **1. Direct** | Copilot calls the MCP server itself | Nothing | Released |
| **2. Your API gateway** | Each call stops at a gateway that you run: Azure, AWS, Apigee, Kong or another. Agent 365 doesn't know it | A gateway | Released |
| **3. Your API gateway, registered** | The same, and Agent 365 knows your gateway | A gateway, and one consent | Preview |
| **4. Microsoft's gateway** | Microsoft calls the system for Copilot | Nothing in Azure | Preview |
| **5. Microsoft's gateway, private** | The same, from an address in your own network, so nothing of yours faces the internet | A subnet that you lend to Microsoft | Preview. It takes [a module from Microsoft](vendor/README.md) |

This is what each path gives you at best, on top of deciding who gets the plugin. Purview always records who asked, and which tools Copilot used.

| | Observe | Secure | Govern |
| --- | --- | --- | --- |
| **1. Direct** | Nothing more | Nothing is checked on the way | Nothing more |
| **2. Your API gateway** | Your gateway logs each call | Your gateway's own limits and filters | You decide which tools exist |
| **3. Your API gateway, registered** | Purview records each call too, and the admin center counts them | Defender and Purview check each call | Administrators also block a system or a single tool |
| **4. Microsoft's gateway** | Purview records each call | Defender checks each call | Administrators approve a system before its first use, and block single tools |
| **5. Microsoft's gateway, private** | As on path 4 | As on path 4, and the system is off the internet | As on path 4 |

**It depends on how you take a path.** Paths 4 and 5 have an easy way: WIQD connects a system in a minute, and nobody is asked. But then no single call is recorded or checked. For that, register the system in Agent 365. So the five paths make 12 options, and **Choose**, **Every option** compares them, each with a live example.

![The page Every option: 12 ways to connect, each with a live example, and what each one lets you see, decide and check](docs/images/options.png)

**Not sure which one?** **Choose**, **What fits you?** asks what matters to you, and puts the best options first.

**On path 5, your network reaches into Microsoft's.** You lend a subnet to the environment that Microsoft runs for Cowork. Its calls then start inside your network, and the system needs no address on the internet. [How that works](docs/how-it-works.md#how-your-network-reaches-into-cowork).

![The route of path 5: Microsoft's gateway has an address in your network, and nobody on the internet can find the system](docs/images/route-private.png)

## If something doesn't work

| What you see | What to do |
| --- | --- |
| Copilot takes another plugin, answers by itself, or gives up | Your account isn't connected to this plugin yet. Go to **Show**, **Get ready**, **Your plugins** |
| A system needs an administrator | Press **Get it approved** or **How to** next to it. After the approval, it takes up to 12 minutes |
| A step of the setup fails | The page says why. Press **Try again**, and it carries on where it stopped |
| Azure has no room in the region | Go back, choose another region, and press **Set up everything** again |
| Something waits for the Start-Studio window | Open the start file again and leave its window open. The work then starts by itself |
| The plugin isn't in Copilot yet | Wait a few minutes, then look under **Plugins** there. Cowork, Autopilot and Code also need usage-based billing |
| A question gets no answer from a new system | New access can take a few minutes to reach every part of Azure. Ask again |
| Copilot had the answer, but keeps it to itself | One of Copilot's own checks did that. It happens a lot with answers from Microsoft Learn. Ask another system |
| A system refuses the sign-in | Open the connection, choose **Renew its sign-in** in the menu at the top right, and enter the key again |
| You can't see the tools of a system | It lists them only after a sign-in. Press **Sign in and read them** |
| Anything else | [Open an issue](https://github.com/scadam/connector-studio/issues). Leave out names, addresses and IDs from your tenant |

## Change or remove it

Open the start file again, then choose:

- **Add or update** to add an option, or to bring everything up to date after you downloaded a newer version. Pages that are open in a browser notice it and reload by themselves.
- **Remove everything** to take the plugins out of Copilot, to remove what the Studio made in Agent 365 and Power Platform, and to delete the resource group and the sign-in apps. You can close the window after a few minutes. Azure finishes by itself, which can take half an hour.

Two things can stay after that. Purview keeps its records for as long as your tenant keeps its audit log. And if you never set up path 5, the connections that WIQD made stay at Microsoft, unused.

## Good to know

- **Use a demo or test tenant.** Setup agrees permissions for the whole tenant. [See which ones](docs/how-it-works.md#permissions).
- **It's an example, not a Microsoft product.** It comes without support and can change at any time.
- **Some of it is a preview,** as the first table above shows. The Studio marks what isn't released.
- **The demo systems aren't the real ones.** They are stand-ins with made-up records, and have no link to the companies whose names they carry. All product names belong to their owners.
- **The Studio does only what you may do.** It acts as the person who is signed in, and it stores no passwords or keys.

## Learn more

- [How it works](docs/how-it-works.md): what runs where, permissions, network, records of a call, and known limits
- [Work on the code](docs/development.md): how it's built, how to test it, and how to add a demo system
- [MIT license](LICENSE)
