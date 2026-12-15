// renderer/src/App.tsx
import { LibraryProvider } from './data/libraryContext';
import MainView from './components/MainView';
import WebsiteView from './pwa-content/WebsiteView'
import AuthGate from './components/AuthGate';
import api from './api/api'
import './style/theme.css';



function App() {
  return (
    <AuthGate>
      <LibraryProvider>
        {api.isElectron ? <MainView /> : <WebsiteView />}
      </LibraryProvider>
    </AuthGate>
  );
}

export default App;
