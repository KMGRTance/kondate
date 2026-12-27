import { clear, shell, notice, qs } from './core.js';
import { recipeView } from './recipe-view.js';

const id = Number(qs('id'));
const host = document.createElement('div');
const view = id ? recipeView(host, id, {
  servings: Number(qs('servings')) || 2, // 人数換算のデフォルトは2人分
  onLoad: (r) => setTitle(r.title),
}) : null;
const { main, setTitle } = shell({ title: 'レシピ', tab: 'recipes', back: '/recipes', actions: view ? [view.actions] : [] });

if (view) {
  host.append(...main.childNodes); // 「読み込み中」を引き継ぐ
  main.append(host);
  view.load();
} else clear(main).append(notice('err', 'レシピが指定されていません。'));
