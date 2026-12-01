// @ts-ignore
import packageJSON from '../package.json';
/**
 * @en Registration method for the main process of Extension
 * @zh 为扩展的主进程的注册方法
 */
export const methods: { [key: string]: (...any: any) => any } = {
    /**
     * @en A method that can be triggered by message
     * @zh 通过 message 触发的方法
     */
    async openPanel() {
        // 默认面板优先使用包名打开，让独立窗口显示插件名称。
        const panelName = Object.keys(packageJSON.panels || {})[0];
        try {
            const opened = await Editor.Panel.open(packageJSON.name);
            if (opened || !panelName) {
                return opened;
            }
        } catch (error) {
            if (!panelName) { throw error; }
        }
        return Editor.Panel.open(`${packageJSON.name}.${panelName}`);
    }
};

/**
 * @en Method Triggered on Extension Startup
 * @zh 扩展启动时触发的方法
 */
export function load() { }

/**
 * @en Method triggered when uninstalling the extension
 * @zh 卸载扩展时触发的方法
 */
export function unload() { }
