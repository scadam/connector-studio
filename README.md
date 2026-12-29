# Connector Studio

**Connect Microsoft 365 Copilot to your business systems, and see what you can monitor, govern and secure on the way.**

You choose a system, choose one of [four paths](#the-four-paths) to it, and approve what Copilot may do there. The Studio makes a plugin from that, and people use it in Chat, Cowork, Autopilot and Code.

![The Studio's home page: one plugin connects the four parts of Copilot to every system, on one of four paths](docs/images/home.png)

- **Try it without an account.** Everything works with made-up data, on your own PC.
- **Show a demo right away.** 17 demo systems look and work like Workday, SAP S/4HANA, ServiceNow, Salesforce and others. Seven ready-made stories bring them together.
- **Answer the questions about risk.** For each path, the Studio shows what Purview, Defender and Agent 365 can see, and what they can stop.

It's a working example, not a Microsoft product. [Good to know](#good-to-know) says what that means.

**On this page:** [Look around first](#look-around-first) · [Set it up in your tenant](#set-it-up-in-your-tenant) · [Show your first demo](#show-your-first-demo) · [Connect a real system](#connect-a-real-system) · [The four paths](#the-four-paths) · [If something doesn't work](#if-something-doesnt-work) · [Change or remove it](#change-or-remove-it) · [Good to know](#good-to-know)

## Look around first

You need no account, and nothing is created anywhere. It takes about five minutes.

1. **Get the code.** [Download it](https://github.com/scadam/connector-studio/archive/refs/heads/main.zip) and unpack the ZIP file.
2. **Start it.** Open `Start-Studio.cmd` in the unpacked folder. On a Mac or on Linux, run `./start-studio.sh` there.
3. **Press "Look around first"** on the page that opens in your browser.

> **Windows warns you?** Choose **More info**, then **Run anyway**. The start file is plain text, so you can read it first.
>
> **It asks for Node.js?** On Windows, say yes. On a Mac or on Linux, get it from [nodejs.org](https://nodejs.org). Then start the file again.

**Your first minute:** go to **Systems**, **Demo systems**, **SAP S/4HANA**, and press **Look inside**. Then press the question **Release the purchase order for the Room Bar 2 housings**. The order changes, just as it would if you asked Copilot.

![The SAP S/4HANA demo right after somebody released a purchase order. The change lights up](docs/images/demo.png)

## Set it up in your tenant

You need:

- [ ] a **demo or test tenant** where you are a **Global Administrator**
- [ ] an **Azure subscription** in that tenant where you have the **Owner** role
- [ ] a **Microsoft 365 Copilot license**, if you want to use the plugins in Copilot
- [ ] **25 minutes**. You press a few buttons, and then it works by itself
- [ ] about **$90 a month** for as long as it runs. Depending on the options, it is between $60 and $240

Then:

1. **Start it** as before, with `Start-Studio.cmd` or `./start-studio.sh`.
2. **Get ready.** The page installs two tools if you don't have them: the Azure CLI, and [WIQD](https://microsoft.github.io/wiqd/), Microsoft's tool for plugins.
3. **Sign in** to both with your administrator account.
4. **Choose** what to create. If you aren't sure, leave it as it is. **What changes in my tenant** has the details.
5. **Press "Set up everything".** The page shows each part as it finishes. At the end, press **Open the Studio**.

![The setup page: choose a subscription, a region and the options, see the price, and press Set up everything](docs/images/setup.png)

**Keep the setup window open while you make plugins,** because WIQD runs in it. To open it again later, start the same file.

## Show your first demo

1. On the Studio's home page, press **Choose a demo**.
2. Pick a story, such as **An invoice is stuck**, and press **Create**. It's ready after two or three minutes.
3. Press **Open Copilot**. There, open **Plugins** and switch on the plugin that the Studio names.
4. Ask the questions that the Studio shows, from the first to the last. Copilot asks you to sign in when it first uses a system.

![The story "An invoice is stuck": what to ask Copilot, and the three systems that the answers come from](docs/images/story.png)

| Story | It connects | The first question |
| --- | --- | --- |
| **Standard demo** | Ten connections, on every path | Compare the connections. Who did each system see? |
| **A new colleague starts** | Workday, ServiceNow, Docusign, Coupa | Is everything ready for Maya's first day? |
| **An invoice is stuck** | SAP S/4HANA, Coupa, Docusign | Why isn't this invoice paid, and should we pay it? |
| **Before the customer call** | Salesforce, Zendesk, Jira, Docusign | What do I need to know before I call Graham? |
| **A product goes on sale** | monday.com, Jira, Coupa, SAP S/4HANA | Can it still go on sale on time? |
| **An office moves** | Asana, ServiceNow, Coupa, Docusign | Is the move on track? |
| **A small company's day** | Shopify, QuickBooks Online, HubSpot, BambooHR | What needs my attention today? |

Setup creates the standard demo for you. Each story is a **workspace** that shows only its own systems, plugins and questions. Workspaces share what they have in common, so nothing is ever set up twice. **New workspace** makes one of your own.

## Connect a real system

1. Open **Systems**, and pick one of 171 MCP servers or 74 REST APIs. The Studio knows their addresses. If a part is yours alone, such as your company's name, it asks for that part and tells you where to find it.
2. Read what it needs: nothing, a user account, a key, or an administrator who sets it up once. Some can't be connected yet, and the list says why.
3. Press **Connect it**. Five short steps take you from there to an approved connection.

**To try that right away,** pick **U.S. Treasury Fiscal Data** under **REST APIs**. It needs no sign-in, and its tools are ready when you arrive.

Your system isn't in the list? Press **Connect** and enter its address.

## The four paths

A path is what stands between Copilot and a system. In general, more control takes more setup.

- An **MCP server** is how a system offers its functions to an AI such as Copilot. Each function is a **tool**.
- An **API gateway** stands in front of systems. It can check, limit and record every call.

| | **1. Direct** | **2. Your API gateway** | **3. Your API gateway, registered** | **4. Microsoft's gateway** |
| --- | --- | --- | --- | --- |
| **What happens** | Copilot calls the MCP server itself | Each call stops at a gateway that you run: Azure, AWS, Apigee, Kong or another | The same, and Agent 365 knows your gateway | The Agent 365 Tooling Gateway calls the system for Copilot |
| **You set up** | Nothing | A gateway | A gateway, and one consent | Nothing in Azure. An administrator approves the system |
| **Monitor** | Purview records who asked, and which tools Copilot used | Your gateway also logs each call | Purview also records each call, and the admin center counts them | Purview also records each call, and the admin center counts them |
| **Govern** | You decide who gets the plugin | You also decide which tools exist | Administrators also block a system or a single tool | Administrators approve it before first use, and block single tools |
| **Secure** | Nothing is checked on the way | Your gateway's own limits and filters | Defender and Purview check each call | Defender checks each call |
| **In December 2026** | Released | Released | Preview | Preview |

Column 3 is about Azure AI Gateway, which setup creates for you. Other gateways get less, and the Studio shows how much. A system without a public address works on paths 2 and 3, where only your gateway gets in.

![The Paths page: 15 questions about monitoring, governing and securing, answered for each path](docs/images/paths.png)

The **Paths** page answers 15 such questions for each path and each kind of gateway. Choose an answer to see what it means, where it ends, and who says so.

## If something doesn't work

| What you see | What to do |
| --- | --- |
| A step of the setup fails | The page says why. Press **Try again**, and it carries on where it stopped |
| Azure has no room in the region | Go back, choose another region, and press **Set up everything** again |
| A plugin waits for WIQD | The setup window is closed. Open the start file again |
| The plugin isn't in Copilot yet | Wait a few minutes, then look under **Plugins** again. Cowork, Autopilot and Code also need usage-based billing |
| A question gets no answer from a new system | New access can take a few minutes to reach every part of Azure. Ask again |
| A system refuses the sign-in | Open the connection, choose **Renew its sign-in** in the menu at the top right, and enter the key again |
| You can't see the tools of a system | It lists them only after a sign-in. Press **Sign in and read them** |
| Anything else | [Open an issue](https://github.com/scadam/connector-studio/issues). Leave out names, addresses and IDs from your tenant |

## Change or remove it

Open the start file again, then choose:

- **Add or update** to add an option, or to bring everything up to date after you downloaded a newer version.
- **Remove everything** to take the plugins out of Copilot, and to delete the resource group and the sign-in apps. You can close the window after two or three minutes. Azure finishes by itself, which can take half an hour.

Two things stay after that. Connections through Microsoft's gateway remain in Agent 365, unused, because WIQD can't delete one yet. And Purview keeps its records for as long as your tenant keeps its audit log.

## Good to know

- **Use a demo or test tenant.** Setup agrees permissions for the whole tenant. [See which ones](docs/how-it-works.md#permissions).
- **It's an example, not a Microsoft product.** It comes without support and can change at any time.
- **Some of it is a preview,** as the table above shows. The Studio marks what isn't released.
- **The demo systems aren't the real ones.** They are stand-ins with made-up records, and have no link to the companies whose names they carry. All product names belong to their owners.
- **The Studio does only what you may do.** It acts as the person who is signed in, and it stores no passwords or keys.

## Learn more

- [How it works](docs/how-it-works.md): what runs where, permissions, network, records of a call, and known limits
- [Work on the code](docs/development.md): how it's built, how to test it, and how to add a demo system
- [MIT license](LICENSE)
