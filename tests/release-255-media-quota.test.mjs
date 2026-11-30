import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = file => readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('1 GiB per account media quota is shared by upload and realm import',()=>{
 const backend=read('backend/server.py');
 assert.match(backend,/SOLVI_MEDIA_QUOTA_MIB\s*=\s*int\(os\.environ\.get\('SOLVI_MEDIA_QUOTA_MIB', '1024'\)\)/);
 assert.match(backend,/SOLVI_MEDIA_QUOTA_BYTES\s*=\s*SOLVI_MEDIA_QUOTA_MIB\s*\*\s*1024\s*\*\s*1024/);
 assert.match(backend,/if used\+disk\.stat\(\)\.st_size>SOLVI_MEDIA_QUOTA_BYTES:/);
 assert.match(backend,/if user_media_bytes\+len\(content\)>SOLVI_MEDIA_QUOTA_BYTES:/);
 assert.doesNotMatch(backend,/75\s*\*\s*1024\s*\*\s*1024/);
 assert.doesNotMatch(backend,/User media quota exceeded \(75 MB\)/);
 assert.match(backend,/User media quota exceeded \({SOLVI_MEDIA_QUOTA_MIB} MiB\)/);
});

test('1 GiB media total does not relax individual file or Flask request limits',()=>{
 const backend=read('backend/server.py');
 assert.match(backend,/disk\.stat\(\)\.st_size>12\*1024\*1024/);
 assert.match(backend,/len\(content\)>12\*1024\*1024/);
 assert.match(backend,/MAX_CONTENT_LENGTH'\] = 100 \* 1024 \* 1024/);
});

test('watcher package and backend version agree on quota release',()=>{
 const version='0.2.255';
 const pkg=JSON.parse(read('package.json'));
 const rel=JSON.parse(read('releases.json'));
 assert.equal(pkg.version,version);
 assert.equal(rel.currentVersion,version);
 assert.equal(rel.releases[0].version,version);
 assert.match(read('backend/server.py'),/version='0\.2\.255'/);
 assert.match(read('backend/install-ubuntu.sh'),/EXPECTED_VERSION=\$\{SOLVI_EXPECTED_VERSION:-0\.2\.255\}/);
 assert.match(read('index.html'),/amorphous-geometry\.js\?v=0\.2\.255/);
});
