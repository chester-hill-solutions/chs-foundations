import { describe, expect, test } from "bun:test";
import { equalsConstantTime, fromBase64, fromBase64Url, toBase64, toBase64Url } from "./encoding.js";

describe("base64", () => {
  test("round-trips arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  test("round-trips input larger than one chunk", () => {
    const bytes = new Uint8Array(0x8001);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 251;
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  test("base64url is unpadded and URL safe", () => {
    const bytes = new Uint8Array([251, 255, 254]);
    const encoded = toBase64Url(bytes);
    expect(encoded).not.toContain("=");
    expect(encoded).not.toMatch(/[+/]/);
    expect(fromBase64Url(encoded)).toEqual(bytes);
  });
});

describe("equalsConstantTime", () => {
  test("accepts equal strings", () => expect(equalsConstantTime("abc", "abc")).toBe(true));
  test("rejects different content of equal length", () => expect(equalsConstantTime("abc", "abd")).toBe(false));
  test("rejects different lengths", () => expect(equalsConstantTime("abc", "abcd")).toBe(false));
  test("accepts empty strings", () => expect(equalsConstantTime("", "")).toBe(true));
});
