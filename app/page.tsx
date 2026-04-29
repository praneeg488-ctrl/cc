'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import {
  MessageSquare,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Send,
  Paperclip,
  Settings,
  Moon,
  Sun,
  Menu,
  FileText,
  ChevronRight,
  Loader2,
  AlertCircle,
  Upload,
  XCircle,
  FileSpreadsheet,
  FileImage,
  BarChart3,
  Zap,
  Search,
  Eye,
  Download,
} from 'lucide-react';

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  image?: string;
}

interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  createdAt: number;
}

interface Document {
  id: string;
  filename: string;
  chunks: number;
  file_type: string;
  uploadDate: string;
}

interface Settings {
  apiKey: string;
  apiUrl: string;
  model: string;
}

interface FileUploadItem {
  file: File;
  progress: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
  documentId?: string;
}

const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  apiUrl: 'https://api.openai.com/v1',
  model: 'gpt-4',
};

const BACKEND_URL = 'http://localhost:8000';
const SETTINGS_STORAGE_KEY = 'finance-ai-settings';

const PROMPT_SUGGESTIONS = [
  { label: 'Summarize financial statements', icon: FileText, query: 'Summarize the key financial statements in the uploaded document' },
  { label: 'Analyze risk factors', icon: AlertCircle, query: 'Identify and analyze the main risk factors mentioned in the document' },
  { label: 'Generate revenue forecast', icon: BarChart3, query: 'Generate a revenue forecast based on the data in the document' },
  { label: 'Create financial visualization', icon: FileImage, query: 'Create a visualization chart from the financial data' },
  { label: 'Extract key metrics', icon: Search, query: 'Extract and list all key financial metrics from the document' },
  { label: 'Compare quarterly performance', icon: Zap, query: 'Compare the quarterly performance metrics across all available periods' },
];

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function loadFromStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveToStorage(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [text]);
  return (
    <button onClick={handleCopy} className="code-block-copy">
      {copied ? 'Copied!' : 'Copy'}
    </button>
  );
}

function CodeBlock({ language, children }: { language?: string; children: string }) {
  return (
    <div className="code-block-wrapper">
      <div className="code-block-header">
        <span>{language || 'code'}</span>
        <CopyButton text={children} />
      </div>
      <SyntaxHighlighter
        style={oneDark}
        language={language || 'text'}
        PreTag="div"
        customStyle={{
          margin: 0,
          borderRadius: '0 0 10px 10px',
          fontSize: '0.85em',
        }}
      >
        {children}
      </SyntaxHighlighter>
    </div>
  );
}

function MarkdownContent({ content }: { content: string }) {
  return (
    <div className="markdown-content">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw]}
        components={{
          code({ className, children, ...props }: React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode }) {
            const match = /language-(\w+)/.exec(className || '');
            const codeStr = String(children).replace(/\n$/, '');
            if (match) {
              return <CodeBlock language={match[1]}>{codeStr}</CodeBlock>;
            }
            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="flex items-start gap-3 animate-fade-in mb-4">
      <div className="w-8 h-8 rounded-full bg-primary-600 flex items-center justify-center flex-shrink-0">
        <Zap size={16} className="text-white" />
      </div>
      <div className="chat-bubble-assistant px-4 py-3">
        <div className="flex gap-1.5">
          <span className="typing-dot w-2 h-2 rounded-full bg-primary-400 inline-block" />
          <span className="typing-dot w-2 h-2 rounded-full bg-primary-400 inline-block" />
          <span className="typing-dot w-2 h-2 rounded-full bg-primary-400 inline-block" />
        </div>
      </div>
    </div>
  );
}

function ChatMessage({ message, theme }: { message: Message; theme: string }) {
  const isUser = message.role === 'user';

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      className={`flex items-start gap-3 mb-4 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
    >
      <div
        className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
          isUser ? 'bg-accent-500' : 'bg-primary-600'
        }`}
      >
        {isUser ? <span className="text-white text-xs font-bold">U</span> : <Zap size={16} className="text-white" />}
      </div>
      <div className={`max-w-[75%] min-w-0 ${isUser ? 'text-right' : 'text-left'}`}>
        <div className={`${isUser ? 'chat-bubble-user' : 'chat-bubble-assistant'} px-4 py-3 inline-block text-left`}>
          {isUser ? (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.content}</p>
          ) : (
            <MarkdownContent content={message.content} />
          )}
        </div>
        {message.image && (
          <div className="mt-2 inline-block">
            <img
              src={message.image}
              alt="Chart"
              className="max-w-full rounded-lg border border-[var(--glass-border)]"
              style={{ maxHeight: 400 }}
            />
          </div>
        )}
        <p className="text-[10px] mt-1 opacity-40">{formatTime(message.timestamp)}</p>
      </div>
    </motion.div>
  );
}

function PromptSuggestionChip({
  suggestion,
  onClick,
}: {
  suggestion: (typeof PROMPT_SUGGESTIONS)[number];
  onClick: (q: string) => void;
}) {
  const Icon = suggestion.icon;
  return (
    <motion.button
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.97 }}
      onClick={() => onClick(suggestion.query)}
      className="flex items-center gap-2 px-3 py-2 rounded-full text-xs font-medium glass hover:bg-[var(--bg-tertiary)] transition-colors whitespace-nowrap"
    >
      <Icon size={14} className="text-primary-400 flex-shrink-0" />
      <span className="text-[var(--text-secondary)]">{suggestion.label}</span>
    </motion.button>
  );
}

export default function FinanceAIBuddy() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [theme, setTheme] = useState<string>('dark');
  const [documents, setDocuments] = useState<Document[]>([]);
  const [uploadItems, setUploadItems] = useState<FileUploadItem[]>([]);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [isDragging, setIsDragging] = useState(false);
  const [docPanelOpen, setDocPanelOpen] = useState(false);
  const [docPanelContent, setDocPanelContent] = useState<string>('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);

  const currentConversation = useMemo(
    () => conversations.find((c) => c.id === currentConversationId) || null,
    [conversations, currentConversationId],
  );

  useEffect(() => {
    const savedConvs = loadFromStorage<Conversation[]>('finance-ai-conversations', []);
    const savedTheme = loadFromStorage<string>('finance-ai-theme', 'dark');
    setConversations(savedConvs);
    setTheme(savedTheme);

    const savedSettings = loadFromStorage<Settings>(SETTINGS_STORAGE_KEY, DEFAULT_SETTINGS);
    const hasExistingSettings = savedSettings.apiKey || (savedSettings.apiUrl !== DEFAULT_SETTINGS.apiUrl) || (savedSettings.model !== DEFAULT_SETTINGS.model);
    if (hasExistingSettings) {
      setSettings(savedSettings);
    } else {
      fetch(`${BACKEND_URL}/config`)
        .then((r) => r.json())
        .then((cfg: { api_url?: string; api_key?: string; model?: string }) => {
          if (cfg.api_url || cfg.api_key || cfg.model) {
            const backendSettings: Settings = {
              apiKey: cfg.api_key || '',
              apiUrl: cfg.api_url || DEFAULT_SETTINGS.apiUrl,
              model: cfg.model || DEFAULT_SETTINGS.model,
            };
            setSettings(backendSettings);
            saveToStorage(SETTINGS_STORAGE_KEY, backendSettings);
          } else {
            setSettings(savedSettings);
          }
        })
        .catch(() => {
          setSettings(savedSettings);
        });
    }
  }, []);

  useEffect(() => {
    if (conversations.length > 0 || localStorage.getItem('finance-ai-conversations')) {
      saveToStorage('finance-ai-conversations', conversations);
    }
  }, [conversations]);

  useEffect(() => {
    if (settings.apiKey || settings.apiUrl !== DEFAULT_SETTINGS.apiUrl || settings.model !== DEFAULT_SETTINGS.model) {
      saveToStorage(SETTINGS_STORAGE_KEY, settings);
    }
  }, [settings]);

  useEffect(() => {
    saveToStorage('finance-ai-theme', theme);
    const html = document.documentElement;
    if (theme === 'light') {
      html.classList.remove('dark');
      html.classList.add('light');
    } else {
      html.classList.remove('light');
      html.classList.add('dark');
    }
  }, [theme]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentConversation?.messages, isStreaming]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 160) + 'px';
    }
  }, [inputText]);

  const fetchDocuments = useCallback(async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/documents`);
      if (res.ok) {
        const data = await res.json();
        const docs: Document[] = (data.documents || []).map((d: Record<string, unknown>) => ({
          id: d.document_id as string,
          filename: d.filename as string,
          chunks: d.chunks as number,
          file_type: d.file_type as string,
          uploadDate: '',
        }));
        setDocuments(docs);
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const updateConversation = useCallback((id: string, updater: (c: Conversation) => Conversation) => {
    setConversations((prev) => prev.map((c) => (c.id === id ? updater(c) : c)));
  }, []);

  const createNewChat = useCallback(() => {
    const newConv: Conversation = {
      id: generateId(),
      title: 'New Chat',
      messages: [],
      createdAt: Date.now(),
    };
    setConversations((prev) => [newConv, ...prev]);
    setCurrentConversationId(newConv.id);
    setInputText('');
  }, []);

  const sendMessage = useCallback(
    async (text?: string) => {
      const content = text || inputText.trim();
      if (!content || isLoading || isStreaming) return;

      let convId = currentConversationId;
      if (!convId) {
        const newConv: Conversation = {
          id: generateId(),
          title: content.slice(0, 50),
          messages: [],
          createdAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setCurrentConversationId(newConv.id);
        convId = newConv.id;
      }

      const userMessage: Message = {
        id: generateId(),
        role: 'user',
        content,
        timestamp: Date.now(),
      };

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          const updated = { ...c, messages: [...c.messages, userMessage] };
          if (c.messages.length === 0) {
            updated.title = content.slice(0, 50);
          }
          return updated;
        }),
      );
      setInputText('');
      if (textareaRef.current) textareaRef.current.style.height = 'auto';

      const assistantMessageId = generateId();
      const assistantMessage: Message = {
        id: assistantMessageId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
      };

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          return { ...c, messages: [...c.messages, assistantMessage] };
        }),
      );

      setIsLoading(true);
      setIsStreaming(true);

      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      try {
        const conv = conversations.find((c) => c.id === convId);
        const history = (conv?.messages || []).map((m) => ({
          role: m.role,
          content: m.content,
        }));
        history.push({ role: 'user', content });

        const res = await fetch(`${BACKEND_URL}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: history,
            api_key: settings.apiKey,
            api_url: settings.apiUrl,
            model: settings.model,
          }),
          signal: abortController.signal,
        });

        if (!res.ok) {
          const errorData = await res.json().catch(() => ({ detail: res.statusText }));
          throw new Error(errorData.detail || `HTTP ${res.status}`);
        }

        setIsLoading(false);

        const reader = res.body?.getReader();
        if (!reader) throw new Error('No reader available');

        const decoder = new TextDecoder();
        let accumulated = '';
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith('data:')) continue;
            const dataStr = trimmed.slice(5).trim();
            if (dataStr === '[DONE]') continue;

            try {
              const parsed = JSON.parse(dataStr);
              if (parsed.error && parsed.message) {
                accumulated += `⚠️ **Error**\n\n${parsed.message}`;
                const currentText = accumulated;
                setConversations((prev) =>
                  prev.map((c) => {
                    if (c.id !== convId) return c;
                    return {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === assistantMessageId ? { ...m, content: currentText } : m,
                      ),
                    };
                  }),
                );
                break;
              }
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                accumulated += delta;
                const currentText = accumulated;
                setConversations((prev) =>
                  prev.map((c) => {
                    if (c.id !== convId) return c;
                    return {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === assistantMessageId ? { ...m, content: currentText } : m,
                      ),
                    };
                  }),
                );
              }
            } catch {}
          }
        }
      } catch (err: unknown) {
        const errorMsg = err instanceof Error && err.name !== 'AbortError' ? err.message : '';
        if (errorMsg) {
          setConversations((prev) =>
            prev.map((c) => {
              if (c.id !== convId) return c;
              return {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === assistantMessageId
                    ? { ...m, content: `Error: ${errorMsg}. Please check your settings and try again.` }
                    : m,
                ),
              };
            }),
          );
        }
      } finally {
        setIsLoading(false);
        setIsStreaming(false);
        abortControllerRef.current = null;
      }
    },
    [inputText, isLoading, isStreaming, currentConversationId, conversations, settings],
  );

  const queryDocument = useCallback(
    async (documentId: string, query: string) => {
      if (!query || isStreaming) return;

      let convId = currentConversationId;
      if (!convId) {
        const newConv: Conversation = {
          id: generateId(),
          title: `RAG: ${query.slice(0, 40)}`,
          messages: [],
          createdAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setCurrentConversationId(newConv.id);
        convId = newConv.id;
      }

      const userMsg: Message = {
        id: generateId(),
        role: 'user',
        content: `[Query Doc] ${query}`,
        timestamp: Date.now(),
      };

      const assistantMsgId = generateId();
      const assistantMsg: Message = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
      };

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          const updated = { ...c, messages: [...c.messages, userMsg, assistantMsg] };
          if (c.messages.length === 0) updated.title = `RAG: ${query.slice(0, 40)}`;
          return updated;
        }),
      );

      setIsStreaming(true);
      setIsLoading(true);

      try {
        const res = await fetch(`${BACKEND_URL}/query`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query,
            document_id: documentId,
            api_key: settings.apiKey,
            api_url: settings.apiUrl,
            model: settings.model,
          }),
        });

        if (!res.ok) {
          const errorData = await res.json().catch(() => ({ detail: res.statusText }));
          throw new Error(errorData.detail || `HTTP ${res.status}`);
        }

        setIsLoading(false);

        const reader = res.body?.getReader();
        if (!reader) throw new Error('No reader');

        const decoder = new TextDecoder();
        let accumulated = '';
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith('data:')) continue;
            const dataStr = trimmed.slice(5).trim();
            if (dataStr === '[DONE]') continue;
            try {
              const parsed = JSON.parse(dataStr);
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                accumulated += delta;
                const currentText = accumulated;
                setConversations((prev) =>
                  prev.map((c) => {
                    if (c.id !== convId) return c;
                    return {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === assistantMsgId ? { ...m, content: currentText } : m,
                      ),
                    };
                  }),
                );
              }
            } catch {}
          }
        }
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : 'Unknown error';
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== convId) return c;
            return {
              ...c,
              messages: c.messages.map((m) =>
                m.id === assistantMsgId ? { ...m, content: `Error: ${errorMsg}` } : m,
              ),
            };
          }),
        );
      } finally {
        setIsStreaming(false);
        setIsLoading(false);
      }
    },
    [currentConversationId, isStreaming, settings],
  );

  const runAgent = useCallback(
    async (documentId: string, task: string) => {
      if (!task || isStreaming) return;

      let convId = currentConversationId;
      if (!convId) {
        const newConv: Conversation = {
          id: generateId(),
          title: `Agent: ${task.slice(0, 40)}`,
          messages: [],
          createdAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setCurrentConversationId(newConv.id);
        convId = newConv.id;
      }

      const userMsg: Message = {
        id: generateId(),
        role: 'user',
        content: `[Agent Task] ${task}`,
        timestamp: Date.now(),
      };

      const assistantMsgId = generateId();
      const assistantMsg: Message = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
      };

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          const updated = { ...c, messages: [...c.messages, userMsg, assistantMsg] };
          if (c.messages.length === 0) updated.title = `Agent: ${task.slice(0, 40)}`;
          return updated;
        }),
      );

      setIsStreaming(true);
      setIsLoading(true);

      try {
        const res = await fetch(`${BACKEND_URL}/agent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            task,
            document_id: documentId,
            api_key: settings.apiKey,
            api_url: settings.apiUrl,
            model: settings.model,
          }),
        });

        if (!res.ok) {
          const errorData = await res.json().catch(() => ({ detail: res.statusText }));
          throw new Error(errorData.detail || `HTTP ${res.status}`);
        }

        setIsLoading(false);

        const reader = res.body?.getReader();
        if (!reader) throw new Error('No reader');

        const decoder = new TextDecoder();
        let accumulated = '';
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('event:') && !trimmed.startsWith('data:')) continue;
            if (trimmed.startsWith('event:')) continue;
            const dataStr = trimmed.slice(5).trim();
            if (dataStr === '[DONE]') continue;
            try {
              const parsed = JSON.parse(dataStr);
              if (parsed.type === 'agent_output' || parsed.type === 'status') {
                const label = parsed.agent ? `**${parsed.agent}:** ` : '';
                accumulated += label + parsed.content + '\n\n';
                const currentText = accumulated;
                setConversations((prev) =>
                  prev.map((c) => {
                    if (c.id !== convId) return c;
                    return {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === assistantMsgId ? { ...m, content: currentText } : m,
                      ),
                    };
                  }),
                );
              } else if (parsed.type === 'error') {
                accumulated += `Error from ${parsed.agent}: ${parsed.content}\n\n`;
                const currentText = accumulated;
                setConversations((prev) =>
                  prev.map((c) => {
                    if (c.id !== convId) return c;
                    return {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === assistantMsgId ? { ...m, content: currentText } : m,
                      ),
                    };
                  }),
                );
              }
            } catch {}
          }
        }
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : 'Unknown error';
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== convId) return c;
            return {
              ...c,
              messages: c.messages.map((m) =>
                m.id === assistantMsgId ? { ...m, content: `Error: ${errorMsg}` } : m,
              ),
            };
          }),
        );
      } finally {
        setIsStreaming(false);
        setIsLoading(false);
      }
    },
    [currentConversationId, isStreaming, settings],
  );

  const generatePlot = useCallback(
    async (documentId: string, query: string) => {
      if (!query || isStreaming) return;

      let convId = currentConversationId;
      if (!convId) {
        const newConv: Conversation = {
          id: generateId(),
          title: `Chart: ${query.slice(0, 40)}`,
          messages: [],
          createdAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setCurrentConversationId(newConv.id);
        convId = newConv.id;
      }

      const userMsg: Message = {
        id: generateId(),
        role: 'user',
        content: `[Generate Chart] ${query}`,
        timestamp: Date.now(),
      };

      const assistantMsgId = generateId();
      const assistantMsg: Message = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
      };

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          const updated = { ...c, messages: [...c.messages, userMsg, assistantMsg] };
          if (c.messages.length === 0) updated.title = `Chart: ${query.slice(0, 40)}`;
          return updated;
        }),
      );

      setIsLoading(true);
      setIsStreaming(true);

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          return {
            ...c,
            messages: c.messages.map((m) =>
              m.id === assistantMsgId ? { ...m, content: 'Generating chart...' } : m,
            ),
          };
        }),
      );

      try {
        const res = await fetch(`${BACKEND_URL}/plot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query,
            document_id: documentId,
            chart_type: 'auto',
            api_key: settings.apiKey,
            api_url: settings.apiUrl,
            model: settings.model,
          }),
        });

        if (!res.ok) {
          const errorData = await res.json().catch(() => ({ detail: res.statusText }));
          throw new Error(errorData.detail || `HTTP ${res.status}`);
        }

        const data = await res.json();
        const image = data.image;

        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== convId) return c;
            return {
              ...c,
              messages: c.messages.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: 'Here is the generated chart:', image }
                  : m,
              ),
            };
          }),
        );
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : 'Unknown error';
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== convId) return c;
            return {
              ...c,
              messages: c.messages.map((m) =>
                m.id === assistantMsgId ? { ...m, content: `Error generating chart: ${errorMsg}` } : m,
              ),
            };
          }),
        );
      } finally {
        setIsLoading(false);
        setIsStreaming(false);
      }
    },
    [currentConversationId, isStreaming, settings],
  );

  const handleUploadFiles = useCallback(
    async (files: FileList | File[]) => {
      const validExts = ['.pdf', '.csv', '.xlsx', '.xls', '.pptx', '.ppt'];
      const newItems: FileUploadItem[] = Array.from(files)
        .filter((f) => {
          const ext = '.' + f.name.split('.').pop()?.toLowerCase();
          return validExts.includes(ext);
        })
        .map((f) => ({ file: f, progress: 0, status: 'pending' as const }));

      if (newItems.length === 0) return;
      setUploadItems((prev) => [...prev, ...newItems]);

      for (let i = 0; i < newItems.length; i++) {
        const item = newItems[i];
        const formData = new FormData();
        formData.append('file', item.file);
        formData.append('api_key', settings.apiKey);
        formData.append('api_url', settings.apiUrl);

        setUploadItems((prev) =>
          prev.map((u, j) => {
            const baseIdx = prev.length - newItems.length + i;
            return j === baseIdx ? { ...u, status: 'uploading', progress: 10 } : u;
          }),
        );

        try {
          const xhr = new XMLHttpRequest();
          await new Promise<void>((resolve, reject) => {
            xhr.upload.addEventListener('progress', (e) => {
              if (e.lengthComputable) {
                const pct = Math.round((e.loaded / e.total) * 90) + 10;
                setUploadItems((prev) =>
                  prev.map((u, j) => {
                    const baseIdx = prev.length - newItems.length + i;
                    return j === baseIdx ? { ...u, progress: pct } : u;
                  }),
                );
              }
            });
            xhr.addEventListener('load', () => {
              if (xhr.status >= 200 && xhr.status < 300) {
                try {
                  const resp = JSON.parse(xhr.responseText);
                  setUploadItems((prev) =>
                    prev.map((u, j) => {
                      const baseIdx = prev.length - newItems.length + i;
                      return j === baseIdx
                        ? { ...u, status: 'done', progress: 100, documentId: resp.document_id }
                        : u;
                    }),
                  );
                } catch {
                  setUploadItems((prev) =>
                    prev.map((u, j) => {
                      const baseIdx = prev.length - newItems.length + i;
                      return j === baseIdx ? { ...u, status: 'done', progress: 100 } : u;
                    }),
                  );
                }
                resolve();
              } else {
                let errMsg = `Upload failed (${xhr.status})`;
                try {
                  const errResp = JSON.parse(xhr.responseText);
                  errMsg = errResp.detail || errMsg;
                } catch {}
                setUploadItems((prev) =>
                  prev.map((u, j) => {
                    const baseIdx = prev.length - newItems.length + i;
                    return j === baseIdx ? { ...u, status: 'error', error: errMsg } : u;
                  }),
                );
                reject(new Error(errMsg));
              }
            });
            xhr.addEventListener('error', () => reject(new Error('Network error')));
            xhr.open('POST', `${BACKEND_URL}/upload`);
            xhr.send(formData);
          });
        } catch (err: unknown) {
          const errorMsg = err instanceof Error ? err.message : 'Upload failed';
          setUploadItems((prev) =>
            prev.map((u, j) => {
              const baseIdx = prev.length - newItems.length + i;
              return j === baseIdx ? { ...u, status: 'error', error: errorMsg } : u;
            }),
          );
        }
      }

      await fetchDocuments();
    },
    [settings, fetchDocuments],
  );

  const deleteDocument = useCallback(
    async (docId: string) => {
      try {
        await fetch(`${BACKEND_URL}/documents/${docId}`, { method: 'DELETE' });
        setDocuments((prev) => prev.filter((d) => d.id !== docId));
      } catch {}
    },
    [],
  );

  const handleRenameConversation = useCallback((id: string, newTitle: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, title: newTitle || c.title } : c)),
    );
    setRenameId(null);
    setRenameText('');
  }, []);

  const handleDeleteConversation = useCallback(
    (id: string) => {
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (currentConversationId === id) {
        setCurrentConversationId(null);
      }
      setDeleteConfirmId(null);
    },
    [currentConversationId],
  );

  const testConnection = useCallback(async () => {
    setConnectionStatus('testing');
    try {
      const headers: Record<string, string> = {};
      if (settings.apiKey && settings.apiKey.trim()) {
        headers['Authorization'] = `Bearer ${settings.apiKey}`;
      }
      const res = await fetch(`${settings.apiUrl.replace(/\/$/, '')}/models`, {
        headers,
        signal: AbortSignal.timeout(10000),
      });
      setConnectionStatus(res.ok ? 'success' : 'error');
    } catch {
      setConnectionStatus('error');
    }
    setTimeout(() => setConnectionStatus('idle'), 3000);
  }, [settings]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer.files.length > 0) {
        handleUploadFiles(e.dataTransfer.files);
      }
    },
    [handleUploadFiles],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    },
    [sendMessage],
  );

  const handleSuggestionClick = useCallback(
    (query: string) => {
      const hasDocs = documents.length > 0;
      if (hasDocs && (query.toLowerCase().includes('chart') || query.toLowerCase().includes('visualization'))) {
        generatePlot(documents[0].id, query);
      } else if (hasDocs) {
        queryDocument(documents[0].id, query);
      } else {
        sendMessage(query);
      }
    },
    [documents, generatePlot, queryDocument, sendMessage],
  );

  const openDocPanel = useCallback(async (doc: Document) => {
    setDocPanelOpen(true);
    setDocPanelContent('Loading document structure...');
    try {
      const res = await fetch(`${BACKEND_URL}/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: 'Provide a detailed structural overview and summary of this document, including all sections, tables, and key content.',
          document_id: doc.id,
          api_key: settings.apiKey,
          api_url: settings.apiUrl,
          model: settings.model,
        }),
      });

      if (!res.ok) {
        setDocPanelContent('Failed to load document structure.');
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        setDocPanelContent('Failed to read response.');
        return;
      }

      const decoder = new TextDecoder();
      let accumulated = '';
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              accumulated += delta;
              setDocPanelContent(accumulated);
            }
          } catch {}
        }
      }
    } catch {
      setDocPanelContent('Error loading document structure.');
    }
  }, [settings]);

  return (
    <div
      className={`h-screen flex overflow-hidden ${theme === 'dark' ? 'bg-surface-dark' : 'bg-surface-light'}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="glass-strong rounded-2xl p-12 text-center"
          >
            <Upload size={48} className="mx-auto mb-4 text-primary-400" />
            <p className="text-lg font-medium text-[var(--text-primary)]">Drop files here to upload</p>
            <p className="text-sm text-[var(--text-muted)] mt-1">PDF, CSV, Excel, PowerPoint</p>
          </motion.div>
        </div>
      )}

      <AnimatePresence>
        {sidebarOpen && (
          <motion.aside
            ref={sidebarRef}
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 280, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeInOut' }}
            className="h-full flex-shrink-0 overflow-hidden border-r border-[var(--border-color)]"
            style={{ background: 'var(--bg-secondary)' }}
          >
            <div className="w-[280px] h-full flex flex-col">
              <div className="p-4 flex items-center justify-between border-b border-[var(--border-color)]">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Conversations</h2>
                <button
                  onClick={createNewChat}
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-secondary)]"
                  title="New Chat"
                >
                  <Plus size={18} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {conversations.length === 0 && (
                  <p className="text-xs text-[var(--text-muted)] text-center py-8">No conversations yet</p>
                )}
                {conversations.map((conv) => (
                  <div key={conv.id}>
                    {renameId === conv.id ? (
                      <div className="flex items-center gap-1 p-2 rounded-lg bg-[var(--bg-tertiary)]">
                        <input
                          type="text"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleRenameConversation(conv.id, renameText);
                            if (e.key === 'Escape') {
                              setRenameId(null);
                              setRenameText('');
                            }
                          }}
                          className="flex-1 bg-transparent text-sm text-[var(--text-primary)] outline-none min-w-0"
                          autoFocus
                        />
                        <button
                          onClick={() => handleRenameConversation(conv.id, renameText)}
                          className="p-1 text-accent-500 hover:text-accent-400"
                        >
                          <Check size={14} />
                        </button>
                        <button
                          onClick={() => {
                            setRenameId(null);
                            setRenameText('');
                          }}
                          className="p-1 text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : deleteConfirmId === conv.id ? (
                      <div className="p-2 rounded-lg bg-red-500/10 border border-red-500/20">
                        <p className="text-xs text-red-400 mb-2">Delete this conversation?</p>
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleDeleteConversation(conv.id)}
                            className="text-xs px-2 py-1 bg-red-500/20 text-red-400 rounded hover:bg-red-500/30"
                          >
                            Delete
                          </button>
                          <button
                            onClick={() => setDeleteConfirmId(null)}
                            className="text-xs px-2 py-1 text-[var(--text-muted)] rounded hover:bg-[var(--bg-tertiary)]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => setCurrentConversationId(conv.id)}
                        className={`w-full flex items-center gap-2 p-2.5 rounded-lg text-left text-sm transition-colors group ${
                          currentConversationId === conv.id
                            ? 'bg-primary-600/15 text-primary-400 border border-primary-500/20'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]'
                        }`}
                      >
                        <MessageSquare size={14} className="flex-shrink-0 opacity-60" />
                        <span className="flex-1 truncate">{conv.title}</span>
                        <div className="hidden group-hover:flex items-center gap-0.5">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenameId(conv.id);
                              setRenameText(conv.title);
                            }}
                            className="p-1 rounded hover:bg-[var(--bg-tertiary)]"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteConfirmId(conv.id);
                            }}
                            className="p-1 rounded hover:bg-red-500/20 text-red-400"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {documents.length > 0 && (
                <div className="border-t border-[var(--border-color)]">
                  <div className="p-3">
                    <h3 className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2">
                      Documents
                    </h3>
                    <div className="space-y-1 max-h-40 overflow-y-auto">
                      {documents.map((doc) => (
                        <div
                          key={doc.id}
                          className="flex items-center gap-2 p-2 rounded-lg hover:bg-[var(--bg-tertiary)] transition-colors group text-[var(--text-secondary)]"
                        >
                          {doc.file_type === 'csv' || doc.file_type === 'excel' ? (
                            <FileSpreadsheet size={14} className="text-accent-500 flex-shrink-0" />
                          ) : (
                            <FileText size={14} className="text-primary-400 flex-shrink-0" />
                          )}
                          <span className="text-xs truncate flex-1">{doc.filename}</span>
                          <div className="hidden group-hover:flex items-center gap-0.5">
                            <button
                              onClick={() => openDocPanel(doc)}
                              className="p-0.5 rounded hover:bg-[var(--bg-tertiary)]"
                              title="View structure"
                            >
                              <Eye size={12} />
                            </button>
                            <button
                              onClick={() => deleteDocument(doc.id)}
                              className="p-0.5 rounded hover:bg-red-500/20 text-red-400"
                              title="Delete"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {uploadItems.length > 0 && (
                <div className="border-t border-[var(--border-color)] p-3">
                  <h3 className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2">
                    Uploads
                  </h3>
                  <div className="space-y-2 max-h-32 overflow-y-auto">
                    {uploadItems.map((item, idx) => (
                      <div key={idx} className="text-xs">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="truncate text-[var(--text-secondary)]">{item.file.name}</span>
                          {item.status === 'done' && <Check size={12} className="text-accent-500 flex-shrink-0" />}
                          {item.status === 'error' && <XCircle size={12} className="text-red-400 flex-shrink-0" />}
                          {item.status === 'uploading' && (
                            <Loader2 size={12} className="text-primary-400 flex-shrink-0 animate-spin" />
                          )}
                        </div>
                        {item.status === 'uploading' && (
                          <div className="w-full h-1 rounded-full bg-[var(--bg-tertiary)]">
                            <div
                              className="h-full rounded-full bg-primary-500 transition-all"
                              style={{ width: `${item.progress}%` }}
                            />
                          </div>
                        )}
                        {item.status === 'error' && (
                          <p className="text-red-400 text-[10px]">{item.error}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-3 border-t border-[var(--border-color)]">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg glass hover:bg-[var(--bg-tertiary)] transition-colors text-sm text-[var(--text-secondary)]"
                >
                  <Upload size={14} />
                  <span>Upload Document</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.csv,.xlsx,.xls,.pptx,.ppt"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 flex items-center justify-between px-4 border-b border-[var(--border-color)] glass-strong z-20">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="p-2 rounded-lg hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-secondary)]"
            >
              <Menu size={18} />
            </button>
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-primary-500 to-primary-700 flex items-center justify-center">
                <Zap size={14} className="text-white" />
              </div>
              <h1 className="text-sm font-semibold text-[var(--text-primary)]">Finance AI Buddy</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {documents.length > 0 && (
              <div className="hidden sm:flex items-center gap-1 mr-2 px-2 py-1 rounded-full bg-accent-500/10 text-accent-500 text-xs">
                <FileText size={12} />
                <span>{documents.length} doc{documents.length !== 1 ? 's' : ''}</span>
              </div>
            )}
            <button
              onClick={() => setSettingsOpen(true)}
              className="p-2 rounded-lg hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-secondary)]"
              title="Settings"
            >
              <Settings size={18} />
            </button>
            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="p-2 rounded-lg hover:bg-[var(--bg-tertiary)] transition-colors text-[var(--text-secondary)]"
              title="Toggle theme"
            >
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-6" style={{ background: 'var(--bg-primary)' }}>
          <div className="max-w-3xl mx-auto">
            {!currentConversation || currentConversation.messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center min-h-[60vh]">
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="text-center mb-10"
                >
                  <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-primary-500 to-primary-700 flex items-center justify-center shadow-lg shadow-primary-500/20">
                    <Zap size={28} className="text-white" />
                  </div>
                  <h2 className="text-2xl font-bold text-[var(--text-primary)] mb-2">Finance AI Buddy</h2>
                  <p className="text-[var(--text-muted)] max-w-md">
                    Your intelligent financial analysis assistant. Upload documents, ask questions, generate charts,
                    and run agentic workflows.
                  </p>
                </motion.div>

                <div className="flex flex-wrap justify-center gap-2 max-w-lg">
                  {PROMPT_SUGGESTIONS.map((s, i) => (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.05 }}
                    >
                      <PromptSuggestionChip suggestion={s} onClick={handleSuggestionClick} />
                    </motion.div>
                  ))}
                </div>

                {documents.length > 0 && (
                  <div className="mt-8 w-full max-w-lg">
                    <h3 className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-3 text-center">
                      Quick Actions with Documents
                    </h3>
                    <div className="grid grid-cols-2 gap-2">
                      {documents.slice(0, 4).map((doc) => (
                        <motion.button
                          key={doc.id}
                          whileHover={{ scale: 1.02 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => queryDocument(doc.id, 'Provide a comprehensive summary of this document')}
                          className="flex items-center gap-2 p-3 rounded-xl glass hover:bg-[var(--bg-tertiary)] transition-colors text-left"
                        >
                          <FileText size={16} className="text-primary-400 flex-shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[var(--text-primary)] truncate">{doc.filename}</p>
                            <p className="text-[10px] text-[var(--text-muted)]">{doc.chunks} chunks</p>
                          </div>
                        </motion.button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                {currentConversation.messages.map((msg) => (
                  <ChatMessage key={msg.id} message={msg} theme={theme} />
                ))}
                {(isLoading || isStreaming) && !currentConversation.messages.some((m) => m.role === 'assistant' && m.content === '') && (
                  <TypingIndicator />
                )}
                <div ref={messagesEndRef} />
              </>
            )}
          </div>
        </main>

        <div className="border-t border-[var(--border-color)] glass-strong" style={{ background: 'var(--bg-secondary)' }}>
          {currentConversation && currentConversation.messages.length > 0 && documents.length > 0 && (
            <div className="max-w-3xl mx-auto px-4 pt-3">
              <div className="flex gap-1.5 overflow-x-auto pb-2 scrollbar-none">
                {PROMPT_SUGGESTIONS.slice(0, 4).map((s, i) => (
                  <button
                    key={i}
                    onClick={() => handleSuggestionClick(s.query)}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] glass hover:bg-[var(--bg-tertiary)] transition-colors whitespace-nowrap text-[var(--text-secondary)]"
                  >
                    <ChevronRight size={10} />
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="max-w-3xl mx-auto px-4 pb-4 pt-1">
            <div className="flex items-end gap-2">
              <div className="flex-1 relative">
                <textarea
                  ref={textareaRef}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    documents.length > 0
                      ? 'Ask about your documents or type a financial query...'
                      : 'Ask a financial question...'
                  }
                  rows={1}
                  className="w-full resize-none rounded-xl px-4 py-3 pr-10 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-2 focus:ring-primary-500/50 transition-all"
                  style={{
                    background: 'var(--bg-tertiary)',
                    maxHeight: 160,
                  }}
                  disabled={isLoading && !isStreaming}
                />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute right-3 bottom-3 p-1 rounded-lg hover:bg-[var(--bg-secondary)] transition-colors text-[var(--text-muted)]"
                  title="Attach file"
                >
                  <Paperclip size={16} />
                </button>
              </div>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => sendMessage()}
                disabled={!inputText.trim() || (isLoading && !isStreaming)}
                className={`p-3 rounded-xl transition-all ${
                  inputText.trim() && !isLoading
                    ? 'bg-primary-600 hover:bg-primary-700 text-white shadow-lg shadow-primary-600/20'
                    : 'bg-[var(--bg-tertiary)] text-[var(--text-muted)] cursor-not-allowed'
                }`}
              >
                {isLoading && !isStreaming ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : isStreaming ? (
                  <div className="w-[18px] h-[18px] rounded-sm bg-red-500 flex items-center justify-center">
                    <div className="w-2 h-2 bg-white rounded-[1px]" />
                  </div>
                ) : (
                  <Send size={18} />
                )}
              </motion.button>
            </div>
            <p className="text-[10px] text-[var(--text-muted)] mt-2 text-center">
              Enter to send, Shift+Enter for new line. Upload PDF, CSV, Excel, or PPT files for analysis.
            </p>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {settingsOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setSettingsOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(_e: React.MouseEvent) => _e.stopPropagation()}
              className="w-full max-w-md rounded-2xl p-6 glass-strong"
              style={{ background: 'var(--bg-secondary)' }}
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">Settings</h2>
                <button
                  onClick={() => setSettingsOpen(false)}
                  className="p-1 rounded-lg hover:bg-[var(--bg-tertiary)] text-[var(--text-muted)]"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">API Key</label>
                  <input
                    type="password"
                    value={settings.apiKey}
                    onChange={(e) => setSettings((s) => ({ ...s, apiKey: e.target.value }))}
                    placeholder="sk-..."
                    className="w-full px-3 py-2.5 rounded-lg text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-2 focus:ring-primary-500/50"
                    style={{ background: 'var(--bg-tertiary)' }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">API URL</label>
                  <input
                    type="text"
                    value={settings.apiUrl}
                    onChange={(e) => setSettings((s) => ({ ...s, apiUrl: e.target.value }))}
                    placeholder="https://api.openai.com/v1"
                    className="w-full px-3 py-2.5 rounded-lg text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-2 focus:ring-primary-500/50"
                    style={{ background: 'var(--bg-tertiary)' }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">Model</label>
                  <input
                    type="text"
                    value={settings.model}
                    onChange={(e) => setSettings((s) => ({ ...s, model: e.target.value }))}
                    placeholder="gpt-4"
                    className="w-full px-3 py-2.5 rounded-lg text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-2 focus:ring-primary-500/50"
                    style={{ background: 'var(--bg-tertiary)' }}
                  />
                </div>

                <div className="flex items-center gap-3">
                  <button
                    onClick={testConnection}
                    disabled={connectionStatus === 'testing'}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium transition-colors disabled:opacity-50"
                  >
                    {connectionStatus === 'testing' ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        Testing...
                      </>
                    ) : connectionStatus === 'success' ? (
                      <>
                        <Check size={14} />
                        Connected!
                      </>
                    ) : connectionStatus === 'error' ? (
                      <>
                        <XCircle size={14} />
                        Failed
                      </>
                    ) : (
                      'Test Connection'
                    )}
                  </button>
                  <button
                    onClick={() => setSettingsOpen(false)}
                    className="flex-1 px-4 py-2.5 rounded-lg glass hover:bg-[var(--bg-tertiary)] text-sm font-medium text-[var(--text-secondary)] transition-colors"
                  >
                    Save & Close
                  </button>
                </div>

                <p className="text-[10px] text-[var(--text-muted)] text-center">
                  Settings are stored locally in your browser.
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {docPanelOpen && (
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className="w-96 h-full border-l border-[var(--border-color)] flex flex-col flex-shrink-0 overflow-hidden"
            style={{ background: 'var(--bg-secondary)' }}
          >
            <div className="p-4 flex items-center justify-between border-b border-[var(--border-color)]">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Document Mirror</h3>
              <button
                onClick={() => setDocPanelOpen(false)}
                className="p-1 rounded-lg hover:bg-[var(--bg-tertiary)] text-[var(--text-muted)]"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <div className="markdown-content">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{docPanelContent}</ReactMarkdown>
              </div>
            </div>
            <div className="p-3 border-t border-[var(--border-color)] flex gap-2">
              <button
                onClick={() => {
                  const blob = new Blob([docPanelContent], { type: 'text/markdown' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'document-structure.md';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg glass hover:bg-[var(--bg-tertiary)] text-xs text-[var(--text-secondary)] transition-colors"
              >
                <Download size={12} />
                Export
              </button>
              <button
                onClick={() => setDocPanelOpen(false)}
                className="flex-1 px-3 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-white text-xs font-medium transition-colors"
              >
                Close
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
