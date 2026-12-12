import { expect } from "nsh/test";
import { absoluteIn, relativeTo } from "./paths";
import { test } from "../testing/testing";

test("on POSIX: relative paths with '/', and back", () => {
  expect(relativeTo("/work", "/work/src/main.rs", "/")).toBe("src/main.rs");
  expect(relativeTo("/work/", "/work/src/main.rs", "/")).toBe("src/main.rs");
  expect(relativeTo("/", "/etc/hosts", "/")).toBe("etc/hosts");
  expect(relativeTo("/work", "/workshop/a.rs", "/")).toBeNull();
  expect(relativeTo("/work", "/work", "/")).toBeNull();
  expect(absoluteIn("/work", "src/main.rs", "/")).toBe("/work/src/main.rs");
  expect(absoluteIn("/work/", "src/main.rs", "/")).toBe("/work/src/main.rs");
  expect(absoluteIn("/", "etc/hosts", "/")).toBe("/etc/hosts");
});

test("on Windows: relative paths with '/', absolute ones with '\\'", () => {
  expect(relativeTo("C:\\work", "C:\\work\\src\\main.rs", "\\")).toBe("src/main.rs");
  expect(relativeTo("C:\\work\\", "C:\\work\\src\\main.rs", "\\")).toBe("src/main.rs");
  expect(relativeTo("C:\\", "C:\\src\\main.rs", "\\")).toBe("src/main.rs");
  expect(relativeTo("C:/work", "C:\\work\\src\\main.rs", "\\")).toBe("src/main.rs");
  expect(relativeTo("C:\\work", "C:\\workshop\\a.rs", "\\")).toBeNull();
  expect(absoluteIn("C:\\work", "src/main.rs", "\\")).toBe("C:\\work\\src\\main.rs");
  expect(absoluteIn("C:\\", "src/main.rs", "\\")).toBe("C:\\src\\main.rs");
  // Round trip.
  const file = "C:\\work\\src\\util\\strings.rs";
  expect(absoluteIn("C:\\work", relativeTo("C:\\work", file, "\\")!, "\\")).toBe(file);
});
