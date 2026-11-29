# 温江项目升级原型

独立的 Vue 3 + TypeScript + Vite + Arco Design 纯前端项目，继承融涞系统交互和布局。使用本项目模拟数据，新增或调整内容标红，每页提供简洁的产品需求说明。

## 运行与验证

Node.js 22.14+（22.x）或24+。命令串行执行：

```sh
npm ci
npm test
npm run build
npm run dev
```

开发及预览端口为5173，访问 `http://127.0.0.1:5173/`。默认首页为标签异常记录，使用 Hash 路由及相对资源路径。`npm run preview` 用于预览构建结果，与开发服务任选一个运行。

## 当前页面

| 一级菜单 | 页面 | 路由 |
| --- | --- | --- |
| 作业监管 | 车辆线路日报 | `#/reports/vehicles` |
| 作业监管 | 收运明细 | `#/reports/details` |
| 作业监管 | 商户日报 | `#/reports/merchants` |
| 作业监管 | 商户月报 | `#/reports/merchant-monthly` |
| 作业监管 | 区域月报 | `#/reports/regions` |
| 商户资产 | 商户管理 | `#/merchants` |
| 商户资产 | 商户收集点 | `#/assets/points` |
| 业务设置 | 联单设置 | `#/settings/units` |
| 业务设置 | 地磅设置 | `#/settings/weighbridge` |

运营总览、餐厨一张图暂不设计；作业计划、收集点报表、风险预警、车辆设备和权限管理不在当前原型范围。不提供派单或实时/预约调度。

## 产品逻辑

- 日报、月报、区域月报及明细均由同一份有效收运记录派生，异常原始记录不计入有效重量和桶数。行政区域仅保留街道。
- 线路为1—16号线；商户配置线路，车辆线路按当天实际停靠点模拟匹配最佳一条，不固定绑定车辆。
- 地磅配置开启后，车辆线路日报按日期＋车牌合计净重并计算准确率，最高100%。来源重量接入时统一换算kg。
- 联单配置开启后商户日报显示联单列，原型模拟近7天已结束日期的凌晨批次。一商户一天一份，编号为日期＋4位流水，机构内唯一。单页PDF可打印5份，重复下载不重新编号。
- 商户收集点使用真实高德底图和约200个模拟点位，支持聚合、街道筛选、线路着色、详情与地图编辑。

页面说明的源文件是 `src/mock/requirements.ts`；当前整理文档见 [产品需求说明](docs/product-requirements.md)。较早的现网审查、客户系统参考文档仅作历史依据。

## 地图与部署

核验地图默认使用百度地图；在地图右上角的显示设置中切换地图和主题。高德保留默认、月光银、远山黛，初始主题为月光银；百度保留默认、浅灰淡蓝、柔和银灰，初始主题为浅灰淡蓝。两种地图分别记忆当前浏览器的选择，切换主题保留点位、视野和轨迹播放状态；百度主题请求超时会恢复默认底图并提示重试。

高德和百度地图均在代码中内置原型浏览器 Key，合并到 `main` 后由 GitHub Actions 自动构建并部署 Pages，无需额外配置百度 Key 或 Secret。百度 Key 位于 `src/utils/baidu-map.ts`，需允许实际访问域名。高德配置可在已忽略的 `.env.local` 中覆盖，参照 `.env.example`：

- `VITE_AMAP_JS_KEY`：高德 JS API Key；兼容 `VITE_AMAP_KEY`。
- `VITE_AMAP_SECURITY_JS_CODE`：如该Key要求安全密钥，则配置此项。

高德环境变量在构建时注入，优先于内置 Key；GitHub Actions 可通过同名仓库 Secrets 覆盖。两种地图底图均需要联网，商户和收运数据仍为模拟数据。

日常开发使用 `dev`。合并到 `main` 后 GitHub Actions 自动部署 Pages；本轮检查不执行提交、推送或部署。

## 服务器版打包与手动部署

保留 GitHub Pages 部署。在 VSCode 的 Run and Debug 中选择“温江前端：打包服务器版（手动上传）”，或执行 `npm run build:server`。上传 `outputs/server/` 中的三个文件至 `/data/wenjiang/frontend/`，在服务器执行 `sh /data/wenjiang/frontend/deploy.sh`。完整命令与 Nginx 配置见 [服务器部署说明](docs/server-deployment.md)。
