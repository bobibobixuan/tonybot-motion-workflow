import './styles.css';
import { mountWorkbench } from './app.ts';

const root = document.getElementById('app');
if (!root) throw new Error('#app not found');
mountWorkbench(root);
