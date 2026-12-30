import type { Person } from '@studio/core';
import { messageOf } from '@studio/microsoft';
import type { Config } from '../config.ts';
import { Problem } from '../problem.ts';
import type { Store } from '../store.ts';
import type { Vault } from './vault.ts';
import { withWiqd, wiqdAccount } from './wiqd.ts';

/** How long Microsoft Entra accepts such a sign-in when nobody ends it earlier. */
const DAYS = 90;

/** What people may know about WIQD's sign-in. The sign-in itself never leaves the vault. */
export interface Deployment {
  /** Whether the Studio can put plugins into Copilot now. */
  ready: boolean;
  /** Whose sign-in it is. Plugins are deployed in this person's name. */
  account: string;
  /** Who gave it to the Studio and agreed to WIQD's terms, when, and until when it lasts at most. */
  by: string;
  at: string;
  until: string;
  /** What a person runs to get such a sign-in, one after the other: agree to WIQD's terms, then sign in. */
  commands: string[];
}

/**
 * WIQD deploys plugins, and Microsoft's service for that accepts only WIQD's own sign-in. A person makes one with a
 * command of WIQD's and hands it to the Studio once.
 */
export class Signing {
  private readonly config: Config;
  private readonly store: Store;
  private readonly vault: Vault;

  constructor(config: Config, store: Store, vault: Vault) {
    this.config = config;
    this.store = store;
    this.vault = vault;
  }

  async state(): Promise<Deployment> {
    const saved = await this.store.get('signing', 'current');
    const wiqd = `npx --yes @microsoft/wiqd@${this.config.wiqdVersion}`;
    const commands = [
      `${wiqd} eula accept wiqd`,
      `${wiqd} auth token get --tenant ${this.config.tenantId || 'contoso.onmicrosoft.com'} --show-token`,
    ];
    const { account = '', by = '', at = '', until = '' } = saved ?? {};
    return { ready: Boolean(saved) && until > new Date().toISOString(), account, by, at, until, commands };
  }

  /** Tries a new sign-in and keeps it. Whoever hands it over has agreed to WIQD's terms, for this Studio. */
  async take(person: Person, given: string): Promise<Deployment> {
    // A terminal can break a long text into lines.
    const signIn = given.replace(/\s+/g, '');
    if (signIn.length < 200) throw new Problem(400, 'invalid', "That isn't a sign-in of WIQD's. It is much longer.");
    const account = await withWiqd({ ...this.settings(), signIn }, wiqdAccount).catch((error: unknown) => {
      throw new Problem(400, 'invalid', `WIQD doesn't accept this sign-in. ${messageOf(error)}`);
    });
    if (!account) throw new Problem(400, 'invalid', "WIQD doesn't accept this sign-in. Make a new one.");
    const now = Date.now();
    const until = new Date(now + DAYS * 86_400_000).toISOString();
    await this.vault.write(signIn, until);
    const at = new Date(now).toISOString();
    await this.store.put('signing', { id: 'current', account, by: person.name, at, until });
    return this.state();
  }

  /** Stops work that WIQD couldn't do. Making a package takes its terms only, everything else its sign-in as well. */
  async assertReady(signedIn = true): Promise<void> {
    const { ready, at } = await this.state();
    if (at && (ready || !signedIn)) return;
    throw new Problem(409, 'wiqd_sign_in', at ? ENDED : NOT_YET);
  }

  /** What WIQD needs for a piece of work. */
  async settingsFor(signedIn: boolean) {
    await this.assertReady(signedIn);
    return { ...this.settings(), signIn: signedIn ? await this.vault.read() : '' };
  }

  private settings() {
    return { script: this.config.wiqdPath, tenantId: this.config.tenantId };
  }
}

const NOT_YET =
  "The Studio can't put anything into Copilot yet. An administrator has to give it WIQD's sign-in once, under Settings.";
const ENDED = "WIQD's sign-in has ended. An administrator can give the Studio a new one under Settings.";
