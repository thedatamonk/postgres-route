import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeKey, decodeValue, linePointers } from "./decode.ts";

const bytes = (hex: string) => Buffer.from(hex.replaceAll(" ", ""), "hex");

// Bytes copied from a real users_spaced page and its index.
test("column values", () => {
  assert.equal(decodeValue("int4", 4, bytes("08020000")), "520");
  assert.equal(decodeValue("text", -1, bytes("13757365725f353230")), "user_520");
  assert.equal(decodeValue("text", -1, bytes("14000000 78")), "x");
  assert.equal(decodeValue("timestamptz", 8, bytes("00789318ddb00200")), "2024-01-01 08:40:00+00");
  assert.equal(decodeValue("timestamptz", 8, bytes("ffffffffffffff7f")), "0xffffffffffffff7f"); // infinity
  assert.equal(decodeValue("text", -1, bytes("0112")), "(stored in the TOAST table)");
});

test("index keys: alignment, short text and missing columns", () => {
  const int4 = { name: "a", type: "int4", len: 4, align: "i" };
  const text = { name: "b", type: "text", len: -1, align: "i" };
  const int8 = { name: "c", type: "int8", len: 8, align: "d" };
  assert.deepEqual(decodeKey([int4], bytes("08020000 00000000")), ["520"]);
  assert.deepEqual(decodeKey([int4, text, int8], bytes("01000000 0578 0000 0200000000000000")), ["1", "x", "2"]);
  assert.deepEqual(decodeKey([int4, int8], bytes("01000000")), ["1"]);
});

test("line pointers", () => {
  const page = Buffer.alloc(8192);
  page.writeUInt16LE(32, 12); // lower: two items
  page.writeUInt32LE((72 << 17) | (1 << 15) | 5312, 24);
  page.writeUInt32LE((2 << 15) | 1, 28);
  assert.deepEqual(linePointers(page), [
    { lp: 1, offset: 5312, state: "normal", length: 72 },
    { lp: 2, offset: 1, state: "redirect", length: 0 },
  ]);
  assert.deepEqual(linePointers(Buffer.alloc(8192)), []); // a page that was never filled in
});
