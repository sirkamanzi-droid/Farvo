import test from 'node:test';
import assert from 'node:assert/strict';
import { closePolygonRing, haversineMetres, isSelfIntersecting, polygonAreaSquareMetres, validatePlotRing, type GpsPoint } from './plotGeometry';
const sample: GpsPoint[] = [
 {latitude:0.1,longitude:32,accuracy:5,timestamp:1},
 {latitude:0.1,longitude:32.001,accuracy:5,timestamp:2},
 {latitude:0.101,longitude:32.001,accuracy:5,timestamp:3},
 {latitude:0.101,longitude:32,accuracy:5,timestamp:4},
];
test('closes a GPS track into a polygon ring',()=>{const ring=closePolygonRing(sample);assert.equal(ring.length,5);assert.deepEqual(ring[0],ring[4]);});
test('calculates positive polygon area',()=>assert.ok(polygonAreaSquareMetres(closePolygonRing(sample))>100));
test('rejects a self-crossing boundary',()=>assert.equal(isSelfIntersecting([[0,0],[1,1],[0,1],[1,0],[0,0]]),true));
test('accepts a simple GPS polygon',()=>assert.equal(validatePlotRing(closePolygonRing(sample)),null));
test('measures GPS distance',()=>assert.ok(haversineMetres(sample[0],sample[1])>100));
