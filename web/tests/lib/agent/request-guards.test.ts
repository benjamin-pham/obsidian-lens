import { describe, expect, it } from "vitest";
import { allowedHosts, hostAllowed, originAllowed } from "@/lib/agent/request-guards";

const mk = (headers: Record<string, string>) =>
  new Request("http://localhost:3000/api/agent/x", { method: "POST", headers });

describe("originAllowed / hostAllowed (DNS rebinding)", () => {
  const cases: [string, Record<string, string>, Record<string, string>, boolean][] = [
    ["localhost, no origin", { host: "localhost:3000" }, {}, true],
    ["localhost + same origin", { host: "localhost:3000", origin: "http://localhost:3000" }, {}, true],
    ["rebind host+origin", { host: "evil.example:3000", origin: "http://evil.example:3000" }, {}, false],
    ["foreign origin", { host: "localhost:3000", origin: "http://evil.example" }, {}, false],
    ["uppercase host", { host: "LOCALHOST:3000" }, {}, true],
    ["trailing dot", { host: "localhost.:3000" }, {}, true],
    ["ipv6", { host: "[::1]:3000" }, {}, true],
    ["ipv6 suffix attack", { host: "[::1].evil:3000" }, {}, false],
    ["127.0.0.1", { host: "127.0.0.1:8080" }, {}, true],
    ["missing host", {}, {}, false],
    ["userinfo in host", { host: "evil@localhost" }, {}, false],
    ["path in host", { host: "localhost/x" }, {}, false],
    ["custom host allowed", { host: "vault.example.com" }, { AGENT_ALLOWED_HOSTS: "vault.example.com" }, true],
    ["custom replaces default", { host: "localhost" }, { AGENT_ALLOWED_HOSTS: "vault.example.com" }, false],
    ["port pinned wrong", { host: "vault.example.com:443" }, { AGENT_ALLOWED_HOSTS: "vault.example.com:8443" }, false],
    ["port pinned right", { host: "vault.example.com:8443" }, { AGENT_ALLOWED_HOSTS: "vault.example.com:8443" }, true],
    ["xfh ignored w/o trust", { host: "10.0.0.5:3000", "x-forwarded-host": "vault.example.com" }, { AGENT_ALLOWED_HOSTS: "vault.example.com" }, false],
    ["xfh trusted", { host: "10.0.0.5:3000", "x-forwarded-host": "vault.example.com" }, { AGENT_ALLOWED_HOSTS: "vault.example.com", AGENT_TRUST_PROXY: "1" }, true],
    ["xfh trusted first value", { host: "10.0.0.5", "x-forwarded-host": "vault.example.com, evil" }, { AGENT_ALLOWED_HOSTS: "vault.example.com", AGENT_TRUST_PROXY: "true" }, true],
    ["origin null", { host: "localhost:3000", origin: "null" }, {}, false],
    ["origin garbage", { host: "localhost:3000", origin: "::nope" }, {}, false],
  ];
  it.each(cases)("%s", (_n, headers, env, expected) => {
    expect(originAllowed(mk(headers), env as NodeJS.ProcessEnv)).toBe(expected);
  });

  it("hostAllowed ignores Origin", () => {
    expect(hostAllowed(mk({ host: "localhost", origin: "http://evil" }), {} as NodeJS.ProcessEnv)).toBe(true);
  });

  it("allowedHosts defaults and parses", () => {
    expect(allowedHosts({} as NodeJS.ProcessEnv).map((h) => h.host)).toEqual(["localhost", "127.0.0.1", "[::1]"]);
    expect(allowedHosts({ AGENT_ALLOWED_HOSTS: " A.com:81 , " } as unknown as NodeJS.ProcessEnv)).toEqual([{ host: "a.com", port: "81" }]);
  });
});
