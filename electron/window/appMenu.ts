import { app, BrowserWindow, Menu, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron'
import type { EditorFormatAction, EditorFormatState } from '../types'
import { sendIpcEvent } from '../ipcContract'

export function setupApplicationMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
    return
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        ...(process.env.VITE_DEV_SERVER_URL
          ? ([{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }] as MenuItemConstructorOptions[])
          : []),
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: '窗口',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

export function showEditorContextMenu(
  event: IpcMainInvokeEvent,
  rawState: Partial<EditorFormatState> | null,
) {
  const sender = event.sender
  const win = BrowserWindow.fromWebContents(sender)
  if (!win || win.isDestroyed()) return

  const state: EditorFormatState = {
    text:
      rawState?.text === 'h1' || rawState?.text === 'h2' || rawState?.text === 'h3'
        ? rawState.text
        : 'paragraph',
    bold: Boolean(rawState?.bold),
    italic: Boolean(rawState?.italic),
    strike: Boolean(rawState?.strike),
    code: Boolean(rawState?.code),
    bullet: Boolean(rawState?.bullet),
    ordered: Boolean(rawState?.ordered),
    quote: Boolean(rawState?.quote),
  }

  const apply = (action: EditorFormatAction) => {
    if (sender.isDestroyed()) return
    sender.focus()
    sendIpcEvent(sender, 'editor:format-action', action)
  }
  const check = (
    label: string,
    active: boolean,
    action: EditorFormatAction,
  ): MenuItemConstructorOptions => ({
    label,
    type: 'checkbox',
    checked: active,
    click: () => apply(action),
  })

  const template: MenuItemConstructorOptions[] = [
    check('加粗', state.bold, 'bold'),
    check('斜体', state.italic, 'italic'),
    check('删除线', state.strike, 'strike'),
    check('行内代码', state.code, 'code'),
    { type: 'separator' },
    {
      label: '文本样式',
      submenu: [
        check('正文', state.text === 'paragraph', 'paragraph'),
        check('标题 1', state.text === 'h1', 'h1'),
        check('标题 2', state.text === 'h2', 'h2'),
        check('标题 3', state.text === 'h3', 'h3'),
      ],
    },
    {
      label: '列表与引用',
      submenu: [
        check('无序列表', state.bullet, 'bullet'),
        check('有序列表', state.ordered, 'ordered'),
        check('引用', state.quote, 'quote'),
      ],
    },
    { type: 'separator' },
    { role: 'undo', label: '撤销' },
    { role: 'redo', label: '重做' },
    { type: 'separator' },
    { role: 'cut', label: '剪切' },
    { role: 'copy', label: '复制' },
    { role: 'paste', label: '粘贴' },
    { type: 'separator' },
    { role: 'selectAll', label: '全选' },
  ]
  Menu.buildFromTemplate(template).popup({ window: win })
}
