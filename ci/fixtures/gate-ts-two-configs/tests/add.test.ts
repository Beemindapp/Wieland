import { test } from "node:test";
import { add } from "../src/add.ts";

test("adds", () => {
  if (add(1, 2) !== 3) throw new Error("wrong sum");
});
