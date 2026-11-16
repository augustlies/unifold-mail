// 归一（Unifold）安卓 App 的唯一入口：Expo 只认 registerRootComponent 注册的根组件。
import { registerRootComponent } from 'expo';

import { App } from './src/App';

registerRootComponent(App);
