import { Link } from 'react-router'
import { useApp } from '../app/context'
import { OfflinePanel } from '../offline/panel'
import { Icon, PageTitle } from '../ui/shared'
import { PlayerFeedback } from './settings/PlayerFeedback'
import { StorageSettings } from './settings/StorageSettings'
import { SkinPicker } from './skins'
import Validation from './validation'
import './settings.css'

const version = import.meta.env.VITE_RELEASE_VERSION || '本地开发版'

function ReleaseNotes() {
  return (
    <section className="settings-releases" aria-label="更新日志">
      <details>
        <summary>
          <strong>更新日志</strong>
          <span className="settings-version">当前版本 {version}</span>
        </summary>
        <ul aria-label="版本记录">
          <li>
            <strong>{version}</strong>{' '}
            计算器始终显示五项属性。修复转生截图中升级箭头和括号导致的漏读，选取同一面板的多张截图后可以一起核对。
            <Link to="/calculator#attributes">核对属性原值</Link>
          </li>
          <li>
            <strong>2027-01-01.6</strong>{' '}
            历史记录可独立浏览，攻略按问题查找。预测验证和旧版导出移入高级工具。修正属性变化后的日均增速和多轮估算。
            <Link to="#advanced">查看高级工具</Link>
          </li>
          <li>
            <strong>2027-01-01.5</strong>{' '}
            计算器合并重复的观测信息。概览先看目标和达标时间，点理论神力可核对原值。三图共用周期和预测开关。
            <Link to="/overview#curves">查看成长曲线</Link>
          </li>
          <li>
            <strong>2027-01-01.4</strong>{' '}
            预测优先显示到达时间。多轮推演并排比较两种方案，展开可核对结算明细。概览改用分栏显示当前和未来的预测。
            <Link to="/forecast">查看本轮预测</Link>
          </li>
          <li>
            <strong>2027-01-01.3</strong>{' '}
            记录页保留最近五条，筛选和导出移至全部历史。预测入口合并，概览与日程优先展示结果。
            <Link to="/records#history">查看全部历史</Link>
          </li>
          <li>
            <strong>2027-01-01.2</strong>{' '}
            手机主菜单移到顶部。多轮推演在历史覆盖结束时从已有进度续算，预测遵守自定最短间隔。修正实测时保留已记转生，导入日期不明的文本时暂停沿用前一天。
            <Link to="/forecast?view=rounds">查看多轮推演</Link>
          </li>
          <li>
            <strong>2027-01-01.1</strong> 从记录页可重新核对工作簿快照和关联余额。预测可回看 24
            小时后的实测，规划分别核算三维和五维预算。大备份支持在校验时取消。
            顶栏统计等级和事件，键盘切页后焦点跟随内容。攻略可搜索属性截图、进度和找回备份。
            <Link to="/guides">查攻略</Link>
          </li>
          <li>
            <strong>2026-12-30.1</strong>{' '}
            新版独立保存。可从原版按档导出备份，在这里恢复。完整备份可保留本档草稿、个人预测和规划。
            <Link to="#backup">恢复备份</Link>
          </li>
          <li>
            <strong>2026-12-29.2</strong>{' '}
            多页编辑时提示草稿冲突，恢复前可核对时区与草稿。预测对账会核对玩家编号。
          </li>
          <li>
            <strong>2026-12-29.1</strong>{' '}
            大档分轮更快，合并前核对记录编号。预测验证读取失败后可重试。
          </li>
          <li>
            <strong>2026-12-17.4</strong> 联网打开助手后自动准备截图识别资源，备齐后可断网选图。
          </li>
          <li>
            <strong>2026-12-17.3</strong> 识别战斗截图时优先使用已下载的本机引擎。
          </li>
          <li>
            <strong>2026-12-17.2</strong>{' '}
            大备份可在后台读取和恢复，读取中可取消。本轮曲线打开更快。
          </li>
          <li>
            <strong>2026-12-17.1</strong>{' '}
            手机录入时保存键靠近等级，截图识别可取消，曲线按需加载。
          </li>
          <li>
            <strong>2026-12-16.1</strong>{' '}
            首笔可直接填等级。概览可查目标进度，历史支持搜索，备份会自动校验。
          </li>
          <li>
            <strong>2026-12-14.6</strong> 可在图内切换曲线。五维目标计入经验加成和生命值。
            <Link to="/forecast?view=attributes">选五维目标</Link>
          </li>
          <li>
            <strong>2026-12-14.5</strong> 回顾时保留所选轮次，等级下降可核对，预测过期可补记。
            <Link to="/forecast">去预测</Link>
          </li>
          <li>
            <strong>2026-12-14.4</strong> 设置中可离线查阅更新日志，按入口试用新功能。
          </li>
          <li>
            <strong>2026-12-14.3</strong> 挂机战报、转生成绩单和长期成长档案可保存为不含昵称和
            ID 的纪念图。
            <Link to="/overview">去概览</Link>
          </li>
          <li>
            <strong>2026-12-14.2</strong> 在「3 步上手」里试着记两笔等级，练习不写入个人档位。
            <Link to="/calculator">去计算器</Link>
          </li>
          <li>
            <strong>2026-12-14.1</strong>{' '}
            在计算器点「修正上次」更正上一笔，更早的记录可在历史列表里编辑。
            <Link to="/records">去记录</Link>
          </li>
        </ul>
      </details>
    </section>
  )
}

function Help() {
  const { tutorial, slot, snapshot } = useApp()
  return (
    <section className="settings-help" aria-label="帮助与反馈">
      <div className="actions">
        <button type="button" onClick={() => tutorial('practice')}>
          <Icon name="book" /> 3 步上手
        </button>
        <button type="button" onClick={() => tutorial('tour')}>
          打开教程
        </button>
        <span className="muted small">练习不写入存档</span>
      </div>
      <ReleaseNotes />
      <PlayerFeedback
        key={slot + '-' + snapshot.generation}
        slot={slot}
        generation={snapshot.generation}
        version={version}
      />
      <details className="settings-fold">
        <summary>关于</summary>
        <strong>无限升级 · 成长助手</strong>
        <p className="small muted">碎金 · 独立开发 · ID 642242</p>
        <p>数据只保存在当前浏览器。迁移时先导出完整备份，再在新位置选择空档恢复。</p>
        <p className="small muted">预测和试算供参考，结算以游戏实际到账为准。</p>
      </details>
    </section>
  )
}

export default function Settings() {
  return (
    <div className="settings-page stack">
      <PageTitle title="设置">
        <nav aria-label="设置快捷入口" className="row">
          <Link to="#backup">
            <Icon name="database-down" /> 本地备份
          </Link>
          <Link to="#advanced">
            <Icon name="clipboard-data" /> 高级工具
          </Link>
        </nav>
      </PageTitle>
      <StorageSettings offline={<OfflinePanel />} validation={<Validation />}>
        <div className="settings-preferences grid">
          <SkinPicker />
          <Help />
        </div>
      </StorageSettings>
    </div>
  )
}
