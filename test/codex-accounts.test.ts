import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import {
  fetchCodexAccounts,
  switchCodexAccount,
  toggleCodexAccount,
} from "../lib/codex-accounts.ts";

function getServerPort(server: http.Server): number {
  const addr = server.address();
  if (addr && typeof addr === "object" && "port" in addr) {
    return addr.port;
  }
  throw new Error("Server not listening on a TCP port");
}

function hasPriorityPayload(body: unknown, accountId: string, priority: number): boolean {
  if (body && typeof body === "object" && "accountId" in body && "priority" in body) {
    const record = body as Record<string, unknown>;
    return record.accountId === accountId && record.priority === priority;
  }
  return false;
}

test("fetchCodexAccounts identifies the lowest priority enabled account as active", async () => {
  const accountsData = [
    {
      id: "acc-1",
      provider: "codex",
      label: "first@codex.com",
      email: "first@codex.com",
      enabled: true,
      priority: 100,
      status: "ready",
      limitWindows: [
        { slot: "primary", utilization: 0.15, resetAt: Date.now() + 100000 },
      ],
    },
    {
      id: "acc-2",
      provider: "codex",
      label: "second@codex.com",
      email: "second@codex.com",
      enabled: true,
      priority: 1,
      status: "ready",
      limitWindows: [
        { slot: "primary", utilization: 0.05, resetAt: Date.now() + 200000 },
      ],
    },
    {
      id: "acc-3",
      provider: "claude",
      label: "claude@test.com",
      enabled: true,
      priority: 1,
      status: "ready",
    },
  ];

  const server = http.createServer((req, res) => {
    if (req.url === "/api/v1/plugins/account-pool/rpc/account.list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, result: accountsData }));
      return;
    }
    if (req.url === "/api/v1/plugins/account-pool/rpc/status.get") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, result: { routing: { codex: true } } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = getServerPort(server);
  const mockUrl = `http://127.0.0.1:${port}`;

  try {
    const result = await fetchCodexAccounts(mockUrl);
    assert.equal(result.accounts.length, 2);
    assert.equal(result.activeAccountId, "acc-2");
    assert.equal(result.routingEnabled, true);

    const activeAcc = result.accounts.find((a) => a.id === "acc-2");
    assert.ok(activeAcc?.isPrimary);
    assert.equal(activeAcc?.utilization, 5);

    const otherAcc = result.accounts.find((a) => a.id === "acc-1");
    assert.equal(otherAcc?.isPrimary, false);
    assert.equal(otherAcc?.utilization, 15);
  } finally {
    server.close();
  }
});

test("switchCodexAccount sets target priority to 1 and demotes others to 100", async () => {
  const operations: Array<{ method: string; body: unknown }> = [];

  const server = http.createServer((req, res) => {
    let bodyStr = "";
    req.on("data", (chunk) => {
      bodyStr += chunk;
    });
    req.on("end", () => {
      const url = req.url ?? "";
      const method = url.split("/").pop() ?? "";
      const body = bodyStr ? JSON.parse(bodyStr) : null;
      operations.push({ method, body });

      if (method === "account.list") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            result: [
              { id: "acc-1", provider: "codex" },
              { id: "acc-2", provider: "codex" },
            ],
          }),
        );
        return;
      }

      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, result: { success: true } }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = getServerPort(server);
  const mockUrl = `http://127.0.0.1:${port}`;

  try {
    const result = await switchCodexAccount("acc-1", mockUrl);
    assert.equal(result.success, true);
    assert.equal(result.activeAccountId, "acc-1");

    const enableCall = operations.find((op) => op.method === "account.enable");
    assert.deepEqual(enableCall?.body, { id: "acc-1" });

    const priorityCalls = operations.filter(
      (op) => op.method === "account.setPriority",
    );
    assert.ok(
      priorityCalls.some((op) => hasPriorityPayload(op.body, "acc-1", 1)),
    );
    assert.ok(
      priorityCalls.some((op) => hasPriorityPayload(op.body, "acc-2", 100)),
    );
  } finally {
    server.close();
  }
});

test("toggleCodexAccount invokes account.enable or account.disable", async () => {
  const operations: string[] = [];

  const server = http.createServer((req, res) => {
    operations.push(req.url ?? "");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, result: {} }));
  });

  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = getServerPort(server);
  const mockUrl = `http://127.0.0.1:${port}`;

  try {
    await toggleCodexAccount("acc-1", true, mockUrl);
    assert.ok(
      operations.some((url) =>
        url.endsWith("/account-pool/rpc/account.enable"),
      ),
    );

    await toggleCodexAccount("acc-1", false, mockUrl);
    assert.ok(
      operations.some((url) =>
        url.endsWith("/account-pool/rpc/account.disable"),
      ),
    );
  } finally {
    server.close();
  }
});
