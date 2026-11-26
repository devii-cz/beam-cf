import { describe, expect, test } from "bun:test";
import {
  shouldClearPinCookie,
  shouldInvalidatePinSession,
} from "./pin";

describe("shouldClearPinCookie", () => {
  test("always clears on HTML challenge", () => {
    expect(
      shouldClearPinCookie({
        htmlChallenge: true,
        cookieHeader: null,
        pinSessionId: null,
      }),
    ).toBe(true);
  });

  test("does not clear API challenge when cookie is missing", () => {
    expect(
      shouldClearPinCookie({
        htmlChallenge: false,
        cookieHeader: null,
        pinSessionId: "fresh-id",
      }),
    ).toBe(false);
  });

  test("clears API challenge when cookie is stale vs current session", () => {
    expect(
      shouldClearPinCookie({
        htmlChallenge: false,
        cookieHeader: "beam_pin=old-id",
        pinSessionId: "fresh-id",
      }),
    ).toBe(true);
  });

  test("clears API challenge when cookie present but session was dropped", () => {
    expect(
      shouldClearPinCookie({
        htmlChallenge: false,
        cookieHeader: "beam_pin=old-id",
        pinSessionId: null,
      }),
    ).toBe(true);
  });

  test("does not clear API challenge when cookie matches session", () => {
    expect(
      shouldClearPinCookie({
        htmlChallenge: false,
        cookieHeader: "beam_pin=same-id",
        pinSessionId: "same-id",
      }),
    ).toBe(false);
  });
});

describe("shouldInvalidatePinSession", () => {
  test("invalidates on newBoot", () => {
    expect(
      shouldInvalidatePinSession({
        newBoot: true,
        pinOff: false,
        pinChanged: false,
      }),
    ).toBe(true);
  });

  test("invalidates when PIN turns off", () => {
    expect(
      shouldInvalidatePinSession({
        newBoot: false,
        pinOff: true,
        pinChanged: false,
      }),
    ).toBe(true);
  });

  test("invalidates when PIN value changes", () => {
    expect(
      shouldInvalidatePinSession({
        newBoot: false,
        pinOff: false,
        pinChanged: true,
      }),
    ).toBe(true);
  });

  test("keeps session on soft reconnect (same boot + same pin)", () => {
    expect(
      shouldInvalidatePinSession({
        newBoot: false,
        pinOff: false,
        pinChanged: false,
      }),
    ).toBe(false);
  });
});
