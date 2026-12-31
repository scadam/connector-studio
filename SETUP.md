# Set it up, step by step

This takes you from the code to your own Copilot Connector Studio with the standard demo running: in your Azure subscription and your Microsoft 365 demo tenant.

**It takes about an hour.** You are busy for 15 minutes of it. The rest is waiting for Azure and Microsoft 365.

1. [Check what you need](#1-check-what-you-need)
2. [Get the code](#2-get-the-code)
3. [Start setup](#3-start-setup)
4. [Sign in](#4-sign-in)
5. [Choose what to create](#5-choose-what-to-create)
6. [Connect your account](#6-connect-your-account)
7. [Approve two systems](#7-approve-two-systems)
8. [Prepare Purview and Defender](#8-prepare-purview-and-defender)
9. [Try everything once](#9-try-everything-once)

After that, [the demo script](DEMO.md) shows you what to do with it. [If something doesn't work](#if-something-doesnt-work) and [how to update or remove it](#update-or-remove-it) are at the end.

## 1. Check what you need

- [ ] **A demo or test tenant** of Microsoft 365. Setup agrees permissions for the whole tenant, so don't use the one that your company works in.
- [ ] An account in it that is a **Global Administrator**. The first person who uses the Studio is this one.
- [ ] An **Azure subscription** in the same tenant, where this account is an **Owner**.
- [ ] A **Microsoft 365 Copilot license** for this account. Cowork, Autopilot and Code also need usage-based billing.
- [ ] **A PC** with Windows, macOS or Linux, for this hour only. Afterwards, everything runs in Azure.
- [ ] About **$135 a month** while everything runs. It's $30 less without the private system, and $25 less without Kong and LiteLLM.

**Do you want path 5,** where Copilot reaches a system inside your own network? Then get [Microsoft's module for it](vendor/README.md) first. You can also add it later.

## 2. Get the code

[Download it](https://github.com/scadam/connector-studio/archive/refs/heads/main.zip) and unpack the ZIP file. Or clone it:

```bash
git clone https://github.com/scadam/connector-studio.git
```

## 3. Start setup

| On | Do this in the folder |
| --- | --- |
| **Windows** | Open `Start-Studio.cmd`. If Windows warns you, choose **More info**, then **Run anyway** |
| **macOS, Linux** | Run `./start-studio.sh` in a terminal |

It needs [Node.js](https://nodejs.org). On Windows, it offers to install that. Then a page opens in your browser. It exists only on your PC.

If the Azure CLI is missing, press **Install it**.

## 4. Sign in

![Setup, step 2: sign in to Azure, and give the Studio a sign-in for WIQD](docs/images/setup-signin.png)

**To Azure and Microsoft Entra.** Enter the name of your tenant, such as `contoso.onmicrosoft.com`, press **Sign in**, and choose your administrator account.

**For WIQD.** [WIQD](https://microsoft.github.io/wiqd/) is Microsoft's tool that puts plugins into Copilot. The Studio runs it in the cloud, and needs a sign-in for it:

1. Read [its terms](https://aka.ms/wiqd/eula), then press **Agree and get it**. They allow tests and demos, and no live environment.
2. Press **Open the window**. A black window opens. Answer `y`, and sign in with the same administrator account.
3. The window shows a long text, once. Copy all of it, and paste it into the field on the page.

> Whoever has this text can deploy plugins as you. The Studio keeps it in a key vault where only the Studio has a role. [What that means](SECURITY.md#secrets). It lasts 90 days at most. **Settings** in the Studio takes a new one.

## 5. Choose what to create

![Setup, step 3: choose the subscription, the region and the options, see the price, and press Set up everything](docs/images/setup.png)

Leave everything as it is if you aren't sure. The options are on, so that every way to connect gets a live example. **What changes in my tenant** lists it all.

Press **Set up everything**. It takes about 40 minutes. You can do something else, but leave the window open and your PC awake.

At the end, press **Open the Studio**. You can close the window of setup now. **Nothing runs on your PC from here on.**

## 6. Connect your account

Copilot uses your own account for every system, and wants to be told once for every plugin. Until then, it often leaves the plugin out without a word.

1. Open **Show**, **Get ready**.
2. Press **Connect them all**, then **Connect**. A page of Microsoft opens. Press **Connect** there too.
3. Come back, and press **It's connected, next**. That is always the same button, a few seconds for each plugin.

![Get ready: every plugin, whether it works, and one button to connect them all](docs/images/ready.png)

## 7. Approve two systems

The standard demo registers two systems in Agent 365: Jira and, with path 5, Oracle NetSuite. That is the point of this option: an administrator has to say yes. This is you.

On the same page, press **How to** next to each of them. The Studio opens the right page of the Microsoft 365 admin center and says what to press. After your yes it takes 3 to 12 minutes. Then press **Look now**, and connect your account to it.

**LiteLLM is optional.** Until you add this gateway to Agent 365, it works as a gateway that Agent 365 doesn't know. **Your tenant**, on the same page, shows how to add it.

## 8. Prepare Purview and Defender

This is optional, but it makes the best moments of a demo. **Your tenant** on the page **Get ready** checks each point, and opens the right page.

| What | Where | Takes effect |
| --- | --- | --- |
| **Stop a question with a card number** | Purview, **Data Loss Prevention**: switch on the default policy for Copilot, or create one for the location *Microsoft 365 Copilot and Copilot Chat* with the information type *Credit Card Number* | After up to 4 hours |
| **Search the audit log** | Purview, **Settings**, **Role groups**: add yourself to *Audit Reader* | After up to an hour |
| **Read what people asked** | Purview, **Settings**, **Role groups**: add yourself to *Data Security AI Content Viewers* | After up to an hour |
| **See plugins and calls in Defender** | Defender, **Settings**, **Security for AI**: switch it on, and *Microsoft 365 activities* too | After some hours |
| **Stop a dangerous call** | Defender, **Settings**, **Security for AI**, **Real-time protection**: create a rule. Without one, Defender only records | After some minutes |

## 9. Try everything once

Press **Try them all**. Every plugin gets a question, and after two or three minutes you see which ones work. Do this again shortly before others watch.

That's it. Your Studio is ready for [the demo](DEMO.md).

**To connect a system of your own,** type its name on the home page. You see every way to it, and choose the workspace that it goes into. **New workspace** makes one for you.

**To let colleagues in,** open **Enterprise applications** in the Microsoft Entra admin center, choose **Copilot Connector Studio**, then **Users and groups**. Give them a role: *Viewer*, *Builder*, *Approver* or *Administrator*. A colleague who wants to create plugins and servers of their own runs setup once with their own account.

## If something doesn't work

| What you see | What to do |
| --- | --- |
| A step of setup fails | The page says why. Press **Try again**, and it carries on where it stopped |
| Azure has no room in the region | Press **Change the choices**, take another region, and go on |
| Setup stopped because the PC went to sleep | Open the start file again. It knows how far it got |
| The Studio says that WIQD can't deploy yet | Give it a new sign-in under **Settings** (the gear at the top right). It ends after 90 days, and when you change your password |
| Copilot takes another plugin, answers by itself, or gives up | Your account isn't connected to this plugin yet. Go to **Show**, **Get ready** |
| A new plugin isn't in Copilot yet | Wait a few minutes. Then look under **Plugins** there, and switch it on |
| A question gets no answer from a new system | New access takes a few minutes to reach every part of Azure. Ask again |
| Copilot had the answer, but keeps it to itself | One of Copilot's own checks did that. It happens a lot with answers from Microsoft Learn. Ask another system |
| The private system answers with an error at first | On path 5, Microsoft has to start its containers after a quiet time. Ask again after two minutes |
| Purview doesn't have the question | It takes 10 to 90 minutes. Ask a few questions an hour before a demo |
| Anything else | [Open an issue](https://github.com/scadam/connector-studio/issues). Leave out names, addresses and IDs from your tenant |

## Update or remove it

Open the start file again, then choose:

- **Add or update** to add an option, or to bring everything up to date after you got a newer version of the code. Only what changed is built again. Pages that are open in a browser reload by themselves.
- **Remove everything** to take the plugins out of Copilot, to remove what the Studio made in Agent 365 and Power Platform, and to delete the resource group and the sign-in apps. Azure needs up to half an hour for that, also after you close the window.

Two things can stay after that. Purview keeps its records for as long as your tenant keeps its audit log. And without path 5, the connections that WIQD made stay at Microsoft, with nothing using them.
