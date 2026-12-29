process.env.NEXT_PUBLIC_APP_ROOT_DOMAIN = "ekulmis.com";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { maySearchEnginesList } = require("../../../web/src/lib/search-engines") as {
  maySearchEnginesList: (host: string, path: string) => boolean;
};

describe("what a search engine may list", () => {
  it("is the product's front page", () => {
    for (const host of ["ekulmis.com", "www.ekulmis.com", "www.ekulmis.com:443"]) {
      expect(maySearchEnginesList(host, "/")).toBe(true);
    }
    expect(maySearchEnginesList("www.ekulmis.com", "/icons/icon-192.png")).toBe(true);
  });

  it("is no school's address, whatever the page", () => {
    for (const path of ["/", "/login", "/verify", "/robots.txt", "/icons/icon-192.png"]) {
      expect(maySearchEnginesList("sinaan.ekulmis.com", path)).toBe(false);
    }
  });

  it("is no sign-in page on the product's own address", () => {
    for (const path of ["/login", "/student-portal/login", "/teacher-portal/login", "/platform/login", "/verify", "/results"]) {
      expect(maySearchEnginesList("www.ekulmis.com", path)).toBe(false);
    }
  });
});
