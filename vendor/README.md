# Microsoft's module for path 5

**You need this only for path 5, "Microsoft Agent 365 Gateway, private".** Everything else works without it.

On that path, the environment that Microsoft runs for Cowork joins your own network, through a subnet that you lend to Microsoft. This is in preview. The PowerShell module that joins the environment isn't published yet, so it isn't in this repository either.

1. **Ask for it.** Your contact at Microsoft, such as your account team, can get you the module that joins Copilot Cowork to a private network.
2. **Put the file here.** Copy `M365CoworkAdmin.psm1` into this folder, next to this page.
3. **Install [PowerShell 7](https://learn.microsoft.com/powershell/scripting/install/install-powershell),** if you don't have it. The version that comes with Windows is too old.
4. **Open the start file again,** `Start-Studio.cmd` or `./start-studio.sh`. Choose **Add or update**, then switch on **Microsoft Agent 365 Gateway, private**.

> **This changes Cowork for your whole tenant.** Every connection that Microsoft runs for Cowork then leaves through your network. Joining can disrupt those connections for up to 30 minutes. So use a demo or test tenant.

[How your network reaches into Cowork](../ARCHITECTURE.md#how-your-network-reaches-into-cowork) says what setup does, step by step, and how it undoes it.

Git ignores everything in this folder except this page. So nobody can publish the module by accident.
