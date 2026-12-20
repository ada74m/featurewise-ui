import { beforeEach, describe, expect, it } from "vitest";
import { devAuth } from "../src/auth.js";
import { definePill, type Pill } from "../src/pill.js";

describe("the pill", () => {
  beforeEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
    definePill();
  });

  // A pill given openSettings, or with no services page to open when it's null.
  function pill(openSettings: (() => void) | null = () => {}) {
    const auth = devAuth([{ id: "ann", groups: ["editor"] }, { id: "bob" }]);
    const element = document.createElement("featurewise-pill") as Pill;
    document.body.append(element);
    element.attach(auth, openSettings ?? undefined);
    const buttons = () => [...element.shadowRoot!.querySelectorAll("button")];
    return { auth, element, buttons };
  }

  it("has a cog only when it's given a services page to open", () => {
    expect(pill().buttons().map(b => b.textContent)).toContain("⚙");
    document.body.replaceChildren();
    expect(pill(null).buttons().map(b => b.textContent)).not.toContain("⚙");
  });

  it("offers to sign in until someone is, then shows who", () => {
    const { auth, buttons } = pill();
    expect(buttons().map(b => b.textContent)).toContain("Sign in");

    buttons().find(b => b.textContent === "ann (editor)")!.click();

    expect(auth.current()?.username).toBe("ann");
    expect(buttons().map(b => b.textContent)).toContain("ann");
    expect(buttons().map(b => b.textContent)).toContain("Log out");
  });

  it("logs out", () => {
    const { auth, buttons } = pill();
    auth.signInAs({ id: "bob" });

    buttons().find(b => b.textContent === "Log out")!.click();

    expect(auth.current()).toBeNull();
  });

  it("opens the services page from its cog", () => {
    let opened = false;
    const { buttons } = pill(() => { opened = true; });

    buttons().find(b => b.title === "Services")!.click();

    expect(opened).toBe(true);
  });

  it("goes straight to the provider to sign in, where sign-in is real", () => {
    const wentFrom: string[] = [];
    const auth = { ...devAuth([]), signIn: async (returnTo: string) => { wentFrom.push(returnTo); } };
    history.replaceState(null, "", "/sample/things");
    const element = document.createElement("featurewise-pill") as Pill;
    document.body.append(element);
    element.attach(auth, () => {});

    [...element.shadowRoot!.querySelectorAll("button")].find(b => b.textContent === "Sign in")!.click();

    expect(wentFrom).toEqual(["/sample/things"]);
  });

  it("keeps its styles in its shadow root", () => {
    const { element } = pill();

    expect(element.shadowRoot!.querySelector("style")).not.toBeNull();
    expect(document.head.querySelector("style")).toBeNull();
  });

  describe("with demos", () => {
    const demos = [{ id: "lost-property", title: "The lost property office" }, { id: "box-office", title: "The theatre box office" }];
    const personas = [
      { id: "traveller", label: "Traveller", demo: "lost-property" },
      { id: "clerk", label: "Clerk", demo: "lost-property" },
      { id: "theatregoer", label: "Theatregoer", demo: "box-office" }
    ];

    function demoPill() {
      const element = document.createElement("featurewise-pill") as Pill;
      document.body.append(element);
      element.attach(devAuth(personas), () => {}, demos);
      const menu = () => element.shadowRoot!.getElementById("menu")!;
      const offered = () => [...menu().querySelectorAll("button")].map(button => button.textContent);
      return { element, menu, offered };
    }

    it("offers only the demo's personas on its pages", () => {
      const { element, offered } = demoPill();

      element.showingService("box-office");

      expect(offered()).toEqual(["Theatregoer"]);
    });

    it("offers every persona, under its demo's title, on a page that belongs to no demo", () => {
      const { element, menu, offered } = demoPill();

      element.showingService("sample");

      expect(offered()).toEqual(["Traveller", "Clerk", "Theatregoer"]);
      expect([...menu().querySelectorAll(".demo")].map(title => title.textContent))
        .toEqual(["The lost property office", "The theatre box office"]);
    });
  });
});
