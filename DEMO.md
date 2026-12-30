# A demo in ten minutes

A simple script for the standard demo. It answers one question: **what happens when you connect Copilot to a business system, and who can see and stop it?**

All records in the demo systems are made up. So you can release orders and approve invoices without a worry.

## Before

| When | What |
| --- | --- |
| **The day before** | [Set up](SETUP.md) the Studio, with the rule in Purview that stops card numbers |
| **An hour before** | Ask the three questions below once. Purview needs 10 to 90 minutes, so you have something to show |
| **Ten minutes before** | Open **Show**, **Get ready**, and press **Try them all**. Whatever isn't green gets **Connect** |

Have these tabs open: the Studio, Copilot, and the Microsoft 365 admin center.

## The script

### 1. "This is what we are going to connect" (1 minute)

- **Open** the home page.
- **Say:** "Copilot knows your mail and your files. Your business runs in other systems. There are five ways to connect them, from *nothing in between* to *completely private*. The systems can be the same. What differs is what you can see and control."
- **Point** at the picture: one plugin, five paths, your systems.

### 2. "Copilot answers from the system" (2 minutes)

- **Open** **Show**. Choose the plugin **Contoso Employee Help** and the question **How many leave days do I have left?** Press **Ask Copilot**.
- **Say,** while Copilot works: "This is a real question to a real Copilot. We follow it on its way."
- **Press** the numbers **1** to **6**, one after the other. For each, read the first sentence on the right. Stay a little longer at two of them:
  - **3, the call:** "Here is what Copilot sent to the system, and what came back."
  - **4, the gateway:** "Your own gateway checked who asks and which tool. Then Purview and Defender read the call, on its way out and on its way back." The page says how long each check took.
- **Say:** "The system saw the person, not a robot with too many rights. So your permissions simply apply."

### 3. "This one doesn't get through" (1 minute)

- **Press** **Questions**, then **With a card number**, and **Ask Copilot**.
- **Say:** "Somebody is careless and pastes a card number. A rule in Purview stops the question at the first stop. No system ever hears of it."
- **Point** at the gray part of the map.

![A question with a card number: a rule in Purview stopped it at the first stop, and everything after that is gray](docs/images/stopped.png)

### 4. "The same system, but private" (2 minutes)

- **Choose** the plugin **SuccessFactors (demo, inside)** and its first question. Press **Ask Copilot**.
- **Say:** "This system has no address on the internet. You lend Microsoft a small part of your network, and Copilot's own environment gets an address there. So the call starts inside your fence."
- **Point** at the green fence that reaches up into Microsoft 365, and at **Everyone else** with the red cross. **Try it yourself** proves it.

You haven't set up path 5? Take **SAP S/4HANA (demo, private)**. There, your own gateway is the only way in.

### 5. "What your administrators see" (3 minutes)

- **Open** **Compare**.
- **Say:** "Every row is a connection. Every column is a place where your team works already. Purview has every question, on every path. Whether it has every single call, and whether Defender reads it, depends on the path."
- **Press** a cell under **Purview** in a row of path 3. **Press** a record: who, which tool, and when. **As in Purview** shows the original.
- **Press** the row **Microsoft Learn** with the number 1. **Say:** "Here, Purview has the question, but not the call. That's the price of having nothing in between."
- **Open** the admin center with the link at the bottom right. **Say:** "The same plugins, in the list that your administrators know. One switch blocks each of them."

### 6. "Which way is the right one for you?" (1 minute)

- **Open** **Guide**. Ask the room what matters: *The system only has a REST API? Nothing may face the internet? Everything has to be on record?* Press what they say.
- **Say:** "This way fits best. And here is one that is live already."

**Close with:** "Pick one system. We can connect it today."

## If they ask

| They ask | Show them |
| --- | --- |
| "Can we do this with SAP, ServiceNow, Workday?" | Type the name into the search on the home page. It shows every way to that system, and you can connect it right there |
| "Who approves this?" | **Connections**, **To decide**. A request says what Copilot could do, who gets it, and what watches over it |
| "Does it work with our own gateway?" | **Systems**, **Gateways**, or the plugins **HubSpot (demo, Kong)** and **Zendesk (demo, LiteLLM)** |
| "Can we use all the connectors of Power Platform?" | **Systems**, **Connectors**, **The whole answer** |
| "How do people sign in? Do we have to register an app?" | **Guide**, **Sign-in**. Enter the address of their own MCP server, and the Studio says what it wants |
| "Which addresses do we have to let in?" | **Guide**, **Network**. The list is current, and so is the rule to paste |
| "Where does our data go?" | **Guide**, **Privacy** |
| Something for security, compliance, network or developers | **Guide**, **Questions** has four for each role, with an answer and something to show |

## For a business audience

Leave out steps 4 and 5, and tell one of these stories instead. All of them are on the home page, under **Workspaces**. The plus sign creates one, and the arrow opens it:

| Story | It connects | The first question |
| --- | --- | --- |
| **A new colleague starts** | Workday, ServiceNow, Docusign, Coupa | Is everything ready for Maya's first day? |
| **An invoice is stuck** | SAP S/4HANA, Coupa, Docusign | Why isn't this invoice paid, and should we pay it? |
| **Before the customer call** | Salesforce, Zendesk, Jira, Docusign | What do I need to know before I call Graham? |
| **A product goes on sale** | monday.com, Jira, Coupa, SAP S/4HANA | Can it still go on sale on time? |
| **An office moves** | Asana, ServiceNow, Coupa, Docusign | Is the move on track? |
| **A small company's day** | Shopify, QuickBooks Online, HubSpot, BambooHR | What needs my attention today? |

A story is ready two or three minutes after you press **Create it**. Its page lists the questions in their order. The system opens next to it, and you see a record change right after Copilot changed it.
