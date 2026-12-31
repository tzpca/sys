import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reshapeGuard } from "../../src/modules/atlas/reshape-guard.js";

const square = {
  type: "Polygon",
  coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
};

describe("Phase 3 reshape data-loss guard", () => {
  it("allows a simple polygon and blocks MultiPolygon or holed polygons", () => {
    assert.deepEqual(reshapeGuard(square), { allowed: true, reason: null });
    const multi = reshapeGuard({
      type: "MultiPolygon",
      coordinates: [square.coordinates, [[[2, 2], [3, 2], [3, 3], [2, 3], [2, 2]]]],
    });
    assert.equal(multi.allowed, false);
    assert.match(multi.reason ?? "", /MultiPolygon/);
    const holed = reshapeGuard({
      type: "Polygon",
      coordinates: [
        square.coordinates[0],
        [[0.2, 0.2], [0.4, 0.2], [0.4, 0.4], [0.2, 0.4], [0.2, 0.2]],
      ],
    });
    assert.equal(holed.allowed, false);
    assert.match(holed.reason ?? "", /holes/);
  });
});
