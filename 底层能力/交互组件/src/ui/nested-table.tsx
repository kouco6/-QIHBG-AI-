import { useEffect, useState } from 'react'
import { ConfigProvider, Table, theme, type TableProps } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import './nested-table.css'

export type NestedTableProps<T extends object> = TableProps<T> & { label: string }
export function NestedTable<T extends object>({ label, ...props }: NestedTableProps<T>) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  const css = getComputedStyle(document.documentElement)
  const color = (name: string) => css.getPropertyValue(name).trim()
  return <ConfigProvider locale={zhCN} theme={{
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    components: { Table: { bodySortBg: color('--card'), headerBg: color('--card'), headerSortActiveBg: color('--card'), headerSortHoverBg: color('--card'), headerSplitColor: 'transparent', cellPaddingBlockSM: 13, cellPaddingInlineSM: 16 } },
    token: { colorPrimary: color('--primary'), colorText: color('--foreground'), colorTextSecondary: color('--muted-foreground'), colorBgContainer: color('--card'), colorBorder: color('--border'), colorBorderSecondary: color('--border'), colorFillAlter: color('--muted'), fontFamily: color('--font-sans'), fontSize: 14, borderRadius: 8 },
  }}><div className="capability-nested-table" aria-label={label}><Table<T> size="small" tableLayout="fixed" {...props}/></div></ConfigProvider>
}
