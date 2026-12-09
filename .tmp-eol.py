import io
import subprocess

files = [
    'miniprogram/pages/index/index.js',
    'miniprogram/pages/index/index.wxml',
    'miniprogram/pages/index/index.wxss',
    'miniprogram/utils/util.js',
    'miniprogram/utils/mock.js',
    'miniprogram/utils/storage.js',
    'miniprogram/pages/role/index.js',
    'miniprogram/packageA/pages/pv/index.js',
    'miniprogram/packageA/pages/pv/index.wxml',
    'miniprogram/packageA/pages/role-detail/index.js',
    'cloudfunctions/login/index.js',
    'miniprogram/app.js',
]

for p in files:
    raw = subprocess.run(['git', 'show', 'HEAD:' + p], capture_output=True).stdout
    crlf = raw.count(b'\r\n')
    lf = raw.count(b'\n') - crlf
    want_crlf = crlf > lf
    s = io.open(p, encoding='utf-8', newline='').read().replace('\r\n', '\n')
    if want_crlf:
        s = s.replace('\n', '\r\n')
    io.open(p, 'w', encoding='utf-8', newline='').write(s)
    print(p, 'HEAD crlf=%d lf=%d ->' % (crlf, lf), 'CRLF' if want_crlf else 'LF')
