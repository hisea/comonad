import { expect } from "nsh/test";
import { decodeText, readFileContent } from "./file";
import { test } from "../testing/testing";

const FIXTURE = decodeURIComponent(new URL("../../fixtures/sample", import.meta.url).pathname);

test("decodeText reads UTF-8", () => {
  expect(decodeText(new TextEncoder().encode("héllo\n"))).toBe("héllo\n");
  expect(decodeText(new Uint8Array())).toBe("");
});

test("decodeText refuses a NUL byte or invalid UTF-8", () => {
  expect(decodeText(new Uint8Array([0x61, 0x00, 0x62]))).toBe(null);
  expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41]))).toBe(null);
});

test("readFileContent tells text from binary", async () => {
  expect(await readFileContent(`${FIXTURE}/docs/notes.txt`)).toMatchObject({
    kind: "text",
    text: "Notes kept beside the code.\n",
  });
  expect((await readFileContent(`${FIXTURE}/image.png`)).kind).toBe("image");
  expect((await readFileContent(`${FIXTURE}/missing.txt`)).kind).toBe("error");
});
