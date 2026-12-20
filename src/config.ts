import type { Link } from "./contract.js";

// The shell's configuration, from services.json on the shell's origin.

export interface ServiceConfig {
  // The URL of the service's module, an ES module whose default export is a ServiceModule.
  module: string;
  // The URL of the service's UI backend, which invokes features at {bff}/{feature}.
  bff: string;
  // False to show the service only as its module renders it: no View switch, no ?view=, and nothing to
  // turn off on the services page. A service can be shown plain unless this says otherwise.
  plain?: boolean;
}

// Whether a service may be shown plain, with its module's rendering turned off.
export const canShowPlain = (config: ShellConfig, service: string): boolean => config.services[service]?.plain !== false;

// Someone a visitor can be. Where there's no real sign-in, as on the local host, the shell makes an
// unsigned token for them; where the sign-in has personas, as the demos' does, the shell names one in
// login_hint and the sign-in signs them in at once. A persona belongs to a demo, the first part of an
// address within its service, such as lost-property in /demos/lost-property/unclaimed-items.
export interface Persona {
  // The username tokens carry, such as traveller.
  id: string;
  label?: string;
  demo?: string;
  groups?: string[];
}

// A demo, as a service such as the demos has several: what it is, the story its data tells so far, what
// to try, who a visitor can be in it, and the link that starts it again from its seed. Its id is the
// first part of its addresses, as with a persona's demo.
export interface DemoConfig {
  id: string;
  title?: string;
  topic?: string;
  about?: string[];
  storySoFar?: string[];
  tryThis?: string[];
  personas?: Persona[];
  reset?: Link;
}

// What services.json said before personas, which the local hosts of services such as the sample still say.
export interface DevUser {
  username: string;
  groups?: string[];
}

// Where people sign in, as an OpenID Connect provider's endpoints, such as a Cognito user pool's managed
// login. The shell signs in with the authorization code flow and PKCE, so its client has no secret.
export interface SignInConfig {
  authorizeUrl: string;
  tokenUrl: string;
  // Where to go to sign out at the provider, with whatever parameters it needs, such as Cognito's
  // client_id and logout_uri.
  logoutUrl: string;
  clientId: string;
  scopes?: string[];
}

export interface ShellConfig {
  // Where "/" goes, such as "/sample/things". Where there are demos, "/" is their home page instead.
  default: string;
  // What the site is called, where there are demos, such as "Featurewise demos": the bar across the top
  // says it, and leads home.
  title?: string;
  // The main site the demos belong to, such as featurewise.dev: the bar ends with a link to it, so a visitor
  // who came from there can go back.
  site?: SiteLink | null;
  services: Record<string, ServiceConfig>;
  // Who a visitor can be: with no real sign-in, each is signed in with an unsigned token; with a sign-in
  // that has personas, by naming them in login_hint.
  personas?: Persona[];
  // The same as personas, in the older form.
  devUsers?: DevUser[];
  // The demos, each with its personas, which are offered as if listed in personas.
  demos?: DemoConfig[];
  // Present where people sign in for real, as on AWS.
  signIn?: SignInConfig;
  // Who every visitor is, where a site offers no choice: one of the personas, whom the shell signs in as
  // whenever nobody is, with no switch between personas in the demo panel, and no pill unless it has a
  // services page to open.
  persona?: string;
}

export interface SiteLink {
  // What the link says, such as "featurewise.dev".
  label: string;
  // Where it goes: an http or https URL.
  url: string;
}

// The shell's own pages live under this prefix, so no service id may start with it.
export const shellPrefix = "_shell";

export function readConfig(json: unknown): ShellConfig {
  const config = json as ShellConfig;
  if (typeof config?.default !== "string" || typeof config.services !== "object" || config.services === null)
    throw new Error("services.json needs a default address and a services object");

  for (const [id, service] of Object.entries(config.services)) {
    if (id.startsWith("_"))
      throw new Error(`a service id can't start with _, which the shell's own pages use: ${id}`);
    if (id.includes("/"))
      throw new Error(`a service id can't contain /: ${id}`);
    if (typeof service?.module !== "string" || typeof service.bff !== "string")
      throw new Error(`the service ${id} needs a module and a bff URL`);
  }
  if (config.site === null)
    delete config.site;
  if (config.site !== undefined
    && (typeof config.site?.label !== "string" || typeof config.site.url !== "string" || !/^https?:\/\//.test(config.site.url)))
    throw new Error("site needs a label and an http or https url");
  if (config.personas !== undefined
    && (!Array.isArray(config.personas) || config.personas.some(persona => typeof persona?.id !== "string")))
    throw new Error("each persona needs an id");
  config.personas ??= config.devUsers?.map(user => ({ id: user.username, groups: user.groups }));
  if (config.demos !== undefined
    && (!Array.isArray(config.demos) || config.demos.some(demo => typeof demo?.id !== "string")))
    throw new Error("each demo needs an id");
  const demoPersonas = (config.demos ?? []).flatMap(demo => (demo.personas ?? []).map(persona => ({ ...persona, demo: demo.id })));
  if (demoPersonas.length)
    config.personas = [...(config.personas ?? []), ...demoPersonas];
  // A persona is named by its id alone, by ?as= and by the sign-in's login_hint, so no id may be two.
  const ids = (config.personas ?? []).map(persona => persona.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined)
    throw new Error(`there's more than one persona called ${repeated}`);

  if (config.persona !== undefined && !ids.includes(config.persona))
    throw new Error(`every visitor is to be ${config.persona}, but there's no persona called that`);

  const signIn = config.signIn;
  if (signIn && [signIn.authorizeUrl, signIn.tokenUrl, signIn.logoutUrl, signIn.clientId].some(v => typeof v !== "string"))
    throw new Error("signIn needs an authorizeUrl, tokenUrl, logoutUrl and clientId");
  return config;
}

// What to call a persona.
export const labelOf = (persona: Persona): string => persona.label ?? persona.id;

export async function loadConfig(url = "/services.json"): Promise<ShellConfig> {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`couldn't load ${url}: ${response.status}`);
  return readConfig(await response.json());
}
