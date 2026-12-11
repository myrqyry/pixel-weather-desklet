/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 myrqyry
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const dither = require("../dither");

test("4x4 Bayer matrix covers each threshold exactly once", () => {
    const matrix = Array.from({length:16}, (_,i)=>dither.threshold(i%4, Math.floor(i/4)));
    assert.deepEqual(matrix.slice().sort((a,b)=>a-b), Array.from({length:16}, (_,i)=>(i+0.5)/16));
    assert.equal(matrix.filter(x=>x<0.25).length, 4);
    assert.equal(dither.threshold(0,0), dither.threshold(4,4));
});
test("ordered quantization gives exact coverage at intermediate levels", () => {
    const levels = Array.from({length:16}, (_,i)=>dither.level(1.25,i%4,Math.floor(i/4)));
    assert.equal(levels.filter(v=>v===2).length,4);
    assert.equal(levels.filter(v=>v===1).length,12);
    assert.equal(dither.level(9,0,0),3);
    assert.equal(dither.level(-1,0,0),0);
});
test("animated modes are deterministic, visibly different and bounded", () => {
    for(const mode of ["aurora","tide","plasma"]) {
        const a=dither.buildRuns(426,616,4,0,mode);
        assert.deepEqual(a,dither.buildRuns(426,616,4,0,mode));
        assert.notDeepEqual(a,dither.buildRuns(426,616,4,1,mode));
        let area=0;
        for(const group of a.groups) for(const r of group) {
            assert.ok(r[0]>=0 && r[1]>=0 && r[2]>0 && r[3]>0);
            assert.ok(r[0]+r[2]<=426 && r[1]+r[3]<=616);
            area+=r[2]*r[3];
        }
        assert.equal(area,426*616);
        assert.ok(a.cells<=24000);
    }
    const big=dither.buildRuns(1600,2400,2,0,"aurora");
    assert.ok(big.cells<=24000);
    assert.ok(big.cell>2);
});
