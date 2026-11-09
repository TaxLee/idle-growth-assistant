import Dexie from 'dexie'

// M1 声明首个数据版本后再由记录流程打开数据库。
export const db = new Dexie('idle-growth-assistant', { autoOpen: false })
