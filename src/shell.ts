import { defaultAddressOf, linkOfDefaultAddress, pathOf, placeOf, shellPath, type Place } from "./address.js";
import type { Auth } from "./auth.js";
import { invoke, isProblem, type Problem } from "./bff.js";
import { canShowPlain, type ShellConfig } from "./config.js";
import { featureOf, type Host, type Link, type ServiceModule, type ShellResponse } from "./contract.js";
import { storedCustomisations, type Customisations } from "./customisation.js";
import { renderDemoHome } from "./demoSite.js";
import { renderGeneric } from "./generic.js";
import { renderServicesPage } from "./servicesPage.js";
import type { Toaster } from "./toast.js";

// Where a result is shown: the page, whose URL follows the links it shows, or an element a component
// embedded, where links followed stay.
interface Frame {
  element: HTMLElement;
  page: boolean;
  onResult?: (response: ShellResponse) => void;
  clear?: () => void;
}

export interface ShellOptions {
  config: ShellConfig;
  auth: Auth;
  main: HTMLElement;
  toaster: Toaster;
  // Called when a request needs someone signed in.
  needsSignIn?: () => void;
  // Called with each place the shell shows, as the persona bar needs.
  onPlace?: (place: Place) => void;
  // Whether to use each module's rendering; yes unless the services page turned it off.
  customisations?: Customisations;
  importModule?: (url: string) => Promise<{ default: ServiceModule }>;
  fetcher?: typeof fetch;
  window?: Window;
  // Where the shell notes, for the browser session, that it has tried signing in as the fixed persona.
  sessionStorage?: Storage;
}

// The shell: it loads each service's module, invokes every link through the service's UI backend, and
// shows the result with the module's handler, or generically if the module has none. Modules never
// invoke anything.
// Noted while the shell signs in as the persona every visitor is, so it tries only once a browser session.
const fixedPersonaTried = "fw-fixed-persona-tried";

export class Shell {
  private readonly modules = new Map<string, Promise<ServiceModule>>();
  // The modules imported so far, for what has to be answered at once.
  private readonly loaded = new Map<string, ServiceModule>();
  // The sign-in being finished at the callback, which a load meanwhile waits for rather than repeating.
  private signingIn: Promise<void> | null = null;
  private readonly page: Frame;
  private readonly window: Window;
  private readonly customisations: Customisations;
  private readonly sessionStorage: Storage;

  constructor(private readonly options: ShellOptions) {
    this.page = { element: options.main, page: true };
    this.window = options.window ?? window;
    this.sessionStorage = options.sessionStorage ?? sessionStorage;
    // A service that can't be shown plain is always dressed, whatever the browser remembers.
    const stored = options.customisations ?? storedCustomisations();
    this.customisations = {
      of: service => (this.canShowPlain(service) ? stored.of(service) : { render: true }),
      set: (service, customisation) => {
        if (this.canShowPlain(service))
          stored.set(service, customisation);
      }
    };
  }

  start(): Promise<void> {
    this.window.addEventListener("popstate", () => void this.load());
    return this.load();
  }

  // Shows whatever the URL says: the default, a page of the shell's own, or the link a service's
  // address stands for, invoked by GET, since a reload or Back repeats it.
  async load(): Promise<void> {
    const { pathname, search } = this.window.location;

    // ?view=plain or ?view=dressed, as in a link from the book, turns the service's module's rendering
    // off or on, as its services page does, and leaves the address.
    const query = new URLSearchParams(search);
    const view = query.get("view");
    if (view !== null) {
      query.delete("view");
      this.window.history.replaceState(null, "", `${pathname}${query.size ? `?${query}` : ""}`);
      const place = placeOf(pathname);
      if (view !== "plain" && view !== "dressed")
        this.options.toaster.show(`There's no view called ${view}: it's plain or dressed.`);
      else if (place.kind === "service")
        this.customisations.set(place.service, { render: view === "dressed" });
      return this.load();
    }

    // ?as=<persona>, as in a link from the book, becomes that persona first, and leaves the address.
    const as = query.get("as");
    if (as !== null) {
      query.delete("as");
      const rest = `${pathname}${query.size ? `?${query}` : ""}`;
      this.window.history.replaceState(null, "", rest);
      const persona = this.options.auth.personas().find(p => p.id === as);
      if (!persona)
        this.options.toaster.show(`There's no persona called ${as}.`);
      else if (this.options.auth.current()?.username !== as) {
        // Becoming them signs them in, which loads the page again, or goes by way of the sign-in.
        this.options.auth.signInAs(persona, rest);
        return;
      }
      return this.load();
    }

    const place = placeOf(pathname, search);

    // Where every visitor is one persona, anyone not signed in as them becomes them first, except while
    // finishing a sign-in. It's tried once a browser session, so a sign-in that fails doesn't send the
    // browser round in circles; the page then loads as it would for anyone not signed in.
    const fixed = this.options.config.persona;
    const signingIn = place.kind === "shell" && place.page === "callback";
    if (fixed !== undefined && !signingIn) {
      if (this.options.auth.current()?.username === fixed)
        this.sessionStorage.removeItem(fixedPersonaTried);
      else if (this.sessionStorage.getItem(fixedPersonaTried) === null) {
        this.sessionStorage.setItem(fixedPersonaTried, fixed);
        this.options.auth.signInAs(this.options.auth.personas().find(p => p.id === fixed)!, `${pathname}${search}`);
        return;
      }
    }

    this.options.onPlace?.(place);

    if (place.kind === "default") {
      const demos = this.options.config.demos ?? [];
      if (demos.length)
        return this.show(this.page, element => renderDemoHome(element, this.options.config.title, demos));
      this.window.history.replaceState(null, "", this.options.config.default);
      return this.load();
    }
    if (place.kind === "shell") {
      if (place.page === "callback") {
        // Finishing sign-in says the user changed, which loads the page again while it's still here.
        // It's noted before it starts, so even a load straight away finds it.
        this.signingIn ??= Promise.resolve().then(() => this.completeSignIn(search)).finally(() => { this.signingIn = null; });
        return this.signingIn;
      }
      if (place.page === "services")
        return this.show(this.page, element => renderServicesPage(element, this.options.config, this.window.location.href, this.customisations));
      return this.show(this.page, element => message(element, "There's no such page."));
    }

    const module = await this.moduleOf(place.service);
    if (!module)
      return this.show(this.page, element => message(element, `There's no service called ${place.service}.`));
    let link: Link | null;
    try {
      link = linkOfDefaultAddress(place.service, place.address) ?? module.addressToLink(place.address);
    } catch {
      link = null;
    }
    if (!link)
      return this.show(this.page, element => message(element, "There's nothing at this address."));
    return this.invokeIn(this.page, link, true);
  }

  // The identity provider sends the user back here after signing in. Once the tokens are in hand, the
  // shell goes back to where the user was, without leaving the callback in the history.
  private async completeSignIn(search: string): Promise<void> {
    let returnTo = "/";
    try {
      returnTo = await this.options.auth.completeSignIn?.(search) ?? "/";
    } catch (error) {
      this.options.toaster.show(String((error as Error).message));
    }
    this.window.history.replaceState(null, "", returnTo);
    this.signingIn = null;
    return this.load();
  }

  // Whether a service may be shown plain, with its module's rendering turned off.
  canShowPlain(service: string): boolean {
    return canShowPlain(this.options.config, service);
  }

  // Whether some service may be shown plain, so the services page has something to turn off.
  get anyCanShowPlain(): boolean {
    return Object.keys(this.options.config.services).some(service => this.canShowPlain(service));
  }

  // Whether the shell shows a service's results with its module's rendering, or generically.
  rendersModule(service: string): boolean {
    return this.customisations.of(service).render;
  }

  // Turns a service's module's rendering on or off, as the services page does, and loads the page again.
  setRendering(service: string, render: boolean): Promise<void> {
    this.customisations.set(service, { render });
    return this.load();
  }

  // Opens the shell's services page.
  openServices(): Promise<void> {
    this.window.history.pushState(null, "", shellPath("services"));
    return this.load();
  }

  // Invokes a command for the shell itself, such as starting a demo again, then says so and loads the
  // page again, to show what it changed.
  async runAndReload(link: Link, done: string): Promise<void> {
    const [service] = featureOf(link);
    const config = this.options.config.services[service];
    if (!config) {
      this.options.toaster.show(`There's no service called ${service}.`);
      return;
    }
    let response: ShellResponse;
    try {
      response = await invoke(config.bff, link, this.options.auth.current()?.token ?? null, this.options.fetcher);
    } catch {
      this.options.toaster.show("Something went wrong. Try again.");
      return;
    }
    if (isProblem(response)) {
      this.handleProblem(response);
      return;
    }
    this.options.toaster.show(done);
    return this.load();
  }

  // Follows a link on the page, as a user's click does.
  follow(link: Link): Promise<void> {
    return this.invokeIn(this.page, link);
  }

  // Invokes a link and shows its result in the frame. Loading an address shows what's already at it, so
  // only following a link moves the page to a new address.
  private async invokeIn(frame: Frame, link: Link, loadingAddress = false): Promise<void> {
    let service: string;
    try {
      [service] = featureOf(link);
    } catch (error) {
      this.options.toaster.show(String((error as Error).message));
      return;
    }
    const config = this.options.config.services[service];
    const module = await this.moduleOf(service);
    if (!config || !module) {
      this.options.toaster.show(`There's no service called ${service}.`);
      return;
    }

    let response: ShellResponse;
    try {
      response = await invoke(config.bff, link, this.options.auth.current()?.token ?? null, this.options.fetcher);
    } catch {
      this.options.toaster.show("Something went wrong. Try again.");
      return;
    }
    if (isProblem(response)) {
      this.handleProblem(response);
      return;
    }

    frame.onResult?.(response);
    // A query moves the page to its address, the module's or else the shell's default one, so a reload
    // or Back invokes it again. A command has no address, so its result is shown without changing the URL.
    if (frame.page && !loadingAddress && response.family === "query")
      this.window.history.pushState(null, "", pathOf(service, module.linkToAddress(link) ?? defaultAddressOf(link)));
    this.show(frame, element => (this.customisations.of(service).render ? module.render(element, response, this.hostFor(frame)) : null)
      ?? renderGeneric(element, response.body, this.hostFor(frame), response.feature));
  }

  // Errors are the shell's to handle, and the page stays as it was.
  private handleProblem(response: ShellResponse): void {
    const problem = (typeof response.body === "object" && response.body !== null ? response.body : {}) as Problem;
    const toast = (text: string) => this.options.toaster.show(text);
    if (response.status === 401) {
      toast("Sign in to do that.");
      this.options.needsSignIn?.();
    } else if (response.status === 403) {
      toast("You may not do that.");
    } else if (response.status >= 500) {
      toast("Something went wrong. Try again.");
    } else {
      toast(problem.detail ?? problem.title ?? `The request failed (${response.status}).`);
    }
  }

  private show(frame: Frame, render: (element: HTMLElement) => () => void): void {
    frame.clear?.();
    frame.element.replaceChildren();
    frame.clear = render(frame.element);
  }

  private hostFor(frame: Frame): Host {
    return {
      follow: (link, where = "here") => void this.invokeIn(where === "page" ? this.page : frame, link),
      toast: text => this.options.toaster.show(text),
      pathOf: link => this.pathOfLink(link),
      embed: (element, link, onResult) => {
        const embedded: Frame = { element, page: false, onResult };
        void this.invokeIn(embedded, link);
        return () => {
          embedded.clear?.();
          element.replaceChildren();
        };
      }
    };
  }

  // A component asks while it renders, so this can't wait for a module to load: a service whose module
  // hasn't been needed yet gets the shell's default address, which loads the same link.
  private pathOfLink(link: Link): string | null {
    let service: string;
    try {
      [service] = featureOf(link);
    } catch {
      return null;
    }
    if (!this.options.config.services[service])
      return null;
    return pathOf(service, this.loaded.get(service)?.linkToAddress(link) ?? defaultAddressOf(link));
  }

  private moduleOf(service: string): Promise<ServiceModule | null> {
    const config = this.options.config.services[service];
    if (!config)
      return Promise.resolve(null);

    let module = this.modules.get(service);
    if (!module) {
      const importModule = this.options.importModule ?? (url => import(/* @vite-ignore */ url));
      module = importModule(new URL(config.module, this.window.location.href).href).then(m => {
        this.loaded.set(service, m.default);
        return m.default;
      });
      this.modules.set(service, module);
    }
    return module;
  }
}

function message(element: HTMLElement, text: string): () => void {
  const paragraph = element.ownerDocument.createElement("p");
  paragraph.className = "fw-message";
  paragraph.textContent = text;
  element.replaceChildren(paragraph);
  return () => element.replaceChildren();
}
