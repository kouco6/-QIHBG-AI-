import { createInstance } from 'i18next';
import zh from './zh-CN.json';
const i18n = createInstance();
void i18n.init({lng:'zh-CN',fallbackLng:'en',resources:{'zh-CN':{translation:zh}},interpolation:{escapeValue:false},initImmediate:false});
export default i18n;
