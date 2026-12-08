# tippecanoe 瓦片切片完整教程

---

## 一、环境安装

### macOS
```bash
# 使用 Homebrew 安装
brew install tippecanoe
```

### Ubuntu/Debian (Linux)
```bash
# 从源码编译
git clone https://github.com/felt/tippecanoe.git
cd tippecanoe
make -j
sudo make install
```

### Windows
Windows原生不支持tippecanoe，推荐方案：
1. 使用 WSL2（Ubuntu子系统）安装Linux版本
2. 使用 Docker 镜像：`jskeates/tippecanoe`
3. 使用在线切片服务

### 验证安装
```bash
tippecanoe -v
# 应输出版本号，如 tippecanoe v2.xx.0
```

---

## 二、数据准备

### GeoJSON 格式要求
- 坐标系统一为 **WGS84（EPSG:4326）** 标准经纬度
- 每个Feature代表一个点位
- 属性字段包含：title, layerId, regionId, desc 等

### 示例 GeoJSON
```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": {
        "type": "Point",
        "coordinates": [116.404, 39.915]
      },
      "properties": {
        "title": "宝箱点位1",
        "layerId": "chest",
        "regionId": "region_mengde",
        "desc": "山坡上的宝箱",
        "isSpoiler": false
      }
    }
  ]
}
```

### 坐标转换注意
- 打点后台导出的坐标已自动转换为 EPSG:4326
- 若使用其他坐标系（如GCJ-02火星坐标），需先转换为WGS84
- 纬度范围限制：-85 ~ 85（Web墨卡托投影限制）
- 经度范围：-180 ~ 180

---

## 三、切片命令

### 基础切片命令（正式打点，不简化点位）
```bash
tippecanoe \
  --output=tiles.mbtiles \
  --zoom=6 \
  --minimum-zoom=0 \
  --layer=markers \
  --no-tile-compression \
  input.geojson
```

**参数说明**：
- `--output`：输出mbtiles文件
- `--zoom=6`：最大缩放层级z6（精细点位）
- `--minimum-zoom=0`：最小缩放层级z0（全局缩略）
- `--layer=markers`：图层名称
- `--no-tile-compression`：不压缩（便于调试，生产环境可去掉）

### ⚠️ 重要：不要使用 --drop-densest-as-needed
```bash
# ❌ 错误：打点数据不要加这个参数！
tippecanoe --output=tiles.mbtiles --zoom=6 --minimum-zoom=0 \
  --drop-densest-as-needed \
  --layer=markers input.geojson

# ✅ 正确：保留全部点位
tippecanoe --output=tiles.mbtiles --zoom=6 --minimum-zoom=0 \
  --layer=markers input.geojson
```
`--drop-densest-as-needed` 会自动简化高密度区域的点位，导致关键标记丢失。地图打点必须保留全部原始点位。

### 输出为WebP格式
```bash
tippecanoe \
  --output=tiles.mbtiles \
  --zoom=6 \
  --minimum-zoom=0 \
  --layer=markers \
  --image-format=webp \
  input.geojson
```

### 按区域分别切片
```bash
# 区域A
tippecanoe --output=region_a.mbtiles --zoom=6 --minimum-zoom=0 \
  --layer=markers --extend-zoom=0 region_a.geojson

# 区域B
tippecanoe --output=region_b.mbtiles --zoom=6 --minimum-zoom=0 \
  --layer=markers --extend-zoom=0 region_b.geojson
```

---

## 四、tile-join 合并多区域瓦片

### 合并两个区域
```bash
tile-join -o merged.mbtiles region_a.mbtiles region_b.mbtiles
```

### 合并并复制到目录结构
```bash
# 合并后导出为静态文件目录
tile-join -o merged.mbtiles region_a.mbtiles region_b.mbtiles

# 从mbtiles解压为z/x/y目录结构
# 使用 mb-util 工具
mb-util merged.mbtiles tiles_dir --image_format=webp
```

### 安装 mb-util
```bash
pip install mbutil
```

---

## 五、CDN目录搭建

### 目标目录结构
```
/map-tiles/
├── v2.1.0/                          # 当前版本
│   ├── region_mengde/
│   │   ├── 0/0/0.webp              # z0 全局
│   │   ├── 1/0/0.webp
│   │   ├── 1/1/0.webp
│   │   ├── ...
│   │   └── 6/63/63.webp            # z6 精细
│   ├── region_liyue/
│   │   └── ...
│   └── region_db.png               # 低性能降级（同目录有.png）
├── v2.0.0/                          # 历史版本归档
│   └── ...
└── archive/                         # 90天后归档
    └── v2.0.0/
```

### 上传步骤
1. 将切片后的目录结构上传至云存储CDN
2. 确保每个瓦片同时存在 `.webp` 和 `.png` 两种格式（低性能设备降级）
3. 配置CDN Referer白名单
4. 在 config 集合中配置 `tileCDNDomain`

### WebP/PNG双格式生成
```bash
# 生成WebP版本
tippecanoe --output=webp.mbtiles --zoom=6 --minimum-zoom=0 \
  --image-format=webp --layer=markers input.geojson
mb-util webp.mbtiles webp_tiles --image_format=webp

# 生成PNG版本
tippecanoe --output=png.mbtiles --zoom=6 --minimum-zoom=0 \
  --image-format=png --layer=markers input.geojson
mb-util png.mbtiles png_tiles --image_format=png

# 将PNG文件复制到WebP目录（同名不同扩展名）
# 最终每个z/x/y/下同时有 .webp 和 .png
```

---

## 六、前端URL拼接验证

前端 `utils/canvas-map.js` 中的URL拼接逻辑：
```
{CDN域名}/map-tiles/{版本}/{区域ID}/{z}/{x}/{y}.webp
```

示例：
```
https://cdn.guihuan-guide.com/map-tiles/v2.1.0/region_mengde/3/6/4.webp
```

### 调试方法
1. 微信开发者工具 → Network面板
2. 筛选瓦片请求，确认URL路径正确
3. 检查返回状态码200
4. 404时应自动降级请求.png
5. 确认瓦片图片尺寸为512×512

---

## 七、增量更新流程

1. 打点后台导出增量CSV（仅新增/修改的点位）
2. 通过 marker-import 云函数导入数据库
3. 如需更新瓦片，重新切片受影响区域
4. 上传至新版本目录（如 v2.2.0）
5. 更新 config 集合 currentGameVersion
6. 旧版本保留90天过渡期

---

## 八、常见问题

| 问题 | 原因 | 解决方案 |
|------|------|----------|
| 瓦片位置偏移 | 坐标系非WGS84 | 转换为EPSG:4326 |
| 点位丢失 | 使用了drop-densest-as-needed | 去掉该参数重新切片 |
| 高缩放层级空白 | 最大zoom设置过低 | --zoom=6 |
| WebP不显示 | CDN未配置WebP MIME类型 | 配置 image/webp |
| 404错误 | 目录结构不匹配 | 检查z/x/y路径 |
| 文件过大 | 未压缩 | 生产环境去掉--no-tile-compression |
