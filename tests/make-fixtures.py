# CHARACTER BASE のバックアップZIPと同じ形の「架空の」テスト用ZIPを作る（本人のデータは使わない）
import json, zipfile, sys, os
out = sys.argv[1]
def make(name, manifest, data, extra_img=True, method=zipfile.ZIP_DEFLATED):
    with zipfile.ZipFile(os.path.join(out, name), 'w') as z:
        if extra_img:
            z.writestr('images/a1/main.png', b'\x89PNG' + os.urandom(200000), compress_type=zipfile.ZIP_STORED)
        z.writestr('manifest.json', json.dumps(manifest), compress_type=method)
        if data is not None:
            z.writestr('data.json', json.dumps(data, ensure_ascii=False), compress_type=method)
        z.writestr('はじめにお読みください.txt', 'test', compress_type=method)
stores = {
  'characters': [
    {'id': 'c_test1', 'name': 'テスト花子', 'favorite': True, 'tagIds': [], 'createdAt': 1, 'updatedAt': 2},
    {'id': 'c_test2', 'name': 'テスト太郎', 'favorite': False, 'tagIds': [], 'createdAt': 1, 'updatedAt': 2},
    {'id': 'c_test3', 'name': 'ごみ箱の人', 'favorite': False, 'tagIds': [], 'createdAt': 1, 'updatedAt': 2, 'deletedAt': 5},
  ],
  'character_variants': [{'id': 'v1', 'characterId': 'c_test1', 'name': '冬服', 'memo': '', 'order': 0, 'createdAt': 1, 'updatedAt': 1}],
  'worlds': [{'id': 'w1', 'name': '学園', 'memo': '', 'createdAt': 1, 'updatedAt': 1}],
  'works': [{'id': 'wk1', 'title': 'テスト作品', 'fields': {}, 'createdAt': 1, 'updatedAt': 1}],
  'work_characters': [{'id': 'wc1', 'workId': 'wk1', 'characterId': 'c_test1', 'role': '主人公'}],
  'character_settings': [{'id': 's1', 'characterId': 'c_test1', 'variantId': None, 'worldId': None, 'fieldKey': 'personality', 'value': '明るい', 'status': 'confirmed', 'locked': True, 'updatedAt': 1}],
}
m = {'app': 'CHARACTER BASE', 'kind': 'full', 'formatVersion': 2, 'appVersion': '1.2.0', 'exportedAt': 1764640000000, 'title': 'test', 'counts': {}, 'files': []}
make('cb-ok.zip', m, {'formatVersion': 2, 'stores': stores})
make('cb-ok-stored.zip', {**m, 'exportedAt': 1764650000000}, {'formatVersion': 2, 'stores': stores}, method=zipfile.ZIP_STORED)
make('cb-newer.zip', {**m, 'formatVersion': 3}, {'formatVersion': 3, 'stores': stores})
make('other-app.zip', {**m, 'app': 'STAMP STUDIO'}, {'formatVersion': 2, 'stores': stores})
make('no-data.zip', m, None)
open(os.path.join(out, 'not-zip.zip'), 'wb').write(b'hello this is not a zip file at all' * 10)
