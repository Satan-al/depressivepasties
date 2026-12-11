const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const source = fs.readFileSync(require('node:path').join(__dirname, '../music-lyrics.js'), 'utf8');
  const {parseLrc, activeLine, playbackPosition, trackSignature} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const lines = parseLrc('[ar:Test]\n[offset:200]\n[00:02.50][00:10.005]One\n[00:01]Intro\n[00:04.123]\n[00:99]bad');
  assert.deepEqual(lines, [{time:800,text:'Intro'},{time:2300,text:'One'},{time:3923,text:''},{time:9805,text:'One'}]);
  assert.equal(activeLine(lines, 799), -1);
  assert.equal(activeLine(lines, 2300), 1);
  assert.equal(activeLine(lines, 900), 0); // seeking backwards
  assert.equal(activeLine([], 0), -1);
  assert.equal(playbackPosition({progress:1000,duration:10000,is_playing:true},500),1500);
  assert.equal(playbackPosition({progress:1000,duration:10000,is_playing:false},500),1000);
  assert.equal(playbackPosition({progress:9000,duration:10000,is_playing:true},5000),10000);
  assert.equal(playbackPosition({progress:1000,duration:100000,is_playing:true},60000),7000);
  assert.equal(trackSignature(null),'');
  assert.notEqual(trackSignature({song:'A',artist:'B',duration:10000}),trackSignature({song:'A',artist:'B',duration:20000}));
  console.log('Lyrics parser, seek, pause, stale-host and matching tests passed');
})().catch(error => { console.error(error); process.exitCode=1; });
