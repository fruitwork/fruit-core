// A throwaway app that uses every public entry of the three released packages.
// release-contracts.yml installs the tarballs into a fresh project and
// type-checks this file against them (NodeNext resolution, lib checks on).
import type { ErrorResponse } from "@fruit/contracts/errors";
import { ERROR_CODES } from "@fruit/contracts";
import { FruitWork } from "@fruit/sdk";
import { APP_TOKEN_PREFIX, callBinding, isAppToken, readBearer } from "@fruit/app-sdk";
import { darkTokens, lightTokens, themeCss } from "@fruit/app-sdk/ui";
import { createHostChannel, HOST_PROTOCOL, type AppToHost, type HostToApp } from "@fruit/app-sdk/host";

const error: ErrorResponse = { error: ERROR_CODES.NOT_FOUND, message: "not found" };
const client = new FruitWork({ baseUrl: "https://api.fruit.work", auth: { kind: "bearer", token: "token" } });
const find: HostToApp = { type: "fruit:find", protocol: HOST_PROTOCOL, query: "invoice" };
const channel = createHostChannel<HostToApp, AppToHost>(
  { postMessage: () => undefined },
  { addEventListener: () => undefined, removeEventListener: () => undefined },
  "https://app.fruit.work",
);
channel.send(find);
void [error, client, callBinding, readBearer, isAppToken(`${APP_TOKEN_PREFIX}x`), themeCss(), lightTokens, darkTokens];
