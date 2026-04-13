import React, { useState, useRef, useEffect } from 'react';
import { Upload, Send, Sparkles, User, Loader2, Bot, History, Trash2, Mic, Square, Volume2 } from 'lucide-react';
import axios from 'axios';
import ReactMarkdown from 'react-markdown';

const NOTES_STORAGE_KEY = 'notebook-llm-notes';
const CONVERSATIONS_STORAGE_KEY = 'notebook-llm-conversations';
const ACTIVE_NOTE_STORAGE_KEY = 'notebook-llm-active-note';
const LEARNER_PROFILE_STORAGE_KEY = 'notebook-llm-learner-profile';
const VOICE_SPEED_STORAGE_KEY = 'notebook-llm-voice-speed';
const VOICE_SPEED_RATES = {
  slow: 0.65,
  normal: 1,
  fast: 1.45,
};
const DEFAULT_PROFILE = {
  answerMode: 'detailed',
  readingSpeed: 'medium',
  questionPatterns: {
    definition: 0,
    explanation: 0,
    comparison: 0,
    steps: 0,
    examples: 0,
    summary: 0,
    other: 0,
  },
  topicStats: {},
};
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'for', 'from', 'how', 'i',
  'in', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'please', 'the', 'this', 'to', 'what',
  'when', 'where', 'which', 'who', 'why', 'with', 'you', 'your',
]);

const getStoredItems = (key) => {
  try {
    const savedValue = localStorage.getItem(key);
    return savedValue ? JSON.parse(savedValue) : [];
  } catch (error) {
    console.error(`Failed to read storage key "${key}":`, error);
    return [];
  }
};

const getStoredNotes = () => {
  const savedNotes = getStoredItems(NOTES_STORAGE_KEY);

  if (!Array.isArray(savedNotes)) {
    return [];
  }

  return savedNotes.map((note) => ({
    ...note,
    content: typeof note.content === 'string' ? note.content : '',
  }));
};

const getStoredConversations = () => {
  const savedConversations = getStoredItems(CONVERSATIONS_STORAGE_KEY);

  if (!savedConversations || Array.isArray(savedConversations) || typeof savedConversations !== 'object') {
    return {};
  }

  return Object.fromEntries(
    Object.entries(savedConversations).map(([noteId, messages]) => [
      noteId,
      Array.isArray(messages) ? messages : [],
    ]),
  );
};

const getStoredLearnerProfile = () => {
  const savedProfile = getStoredItems(LEARNER_PROFILE_STORAGE_KEY);

  if (!savedProfile || Array.isArray(savedProfile) || typeof savedProfile !== 'object') {
    return DEFAULT_PROFILE;
  }

  return {
    ...DEFAULT_PROFILE,
    ...savedProfile,
    questionPatterns: {
      ...DEFAULT_PROFILE.questionPatterns,
      ...(savedProfile.questionPatterns || {}),
    },
    topicStats:
      savedProfile.topicStats && typeof savedProfile.topicStats === 'object' && !Array.isArray(savedProfile.topicStats)
        ? savedProfile.topicStats
        : {},
  };
};

const detectQuestionPattern = (question) => {
  const normalizedQuestion = question.toLowerCase();

  if (/compare|difference|versus|vs\b/.test(normalizedQuestion)) return 'comparison';
  if (/example|sample|case|scenario/.test(normalizedQuestion)) return 'examples';
  if (/step|process|procedure|how to/.test(normalizedQuestion)) return 'steps';
  if (/summary|summarize|overview|brief/.test(normalizedQuestion)) return 'summary';
  if (/what is|define|meaning|term/.test(normalizedQuestion)) return 'definition';
  if (/explain|why|describe|how does/.test(normalizedQuestion)) return 'explanation';

  return 'other';
};

const extractTopicCandidates = (question) =>
  question
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));

const buildUpdatedProfile = (profile, question, selectedAnswerMode, selectedReadingSpeed) => {
  const pattern = detectQuestionPattern(question);
  const topicStats = { ...profile.topicStats };

  extractTopicCandidates(question).slice(0, 4).forEach((topic) => {
    topicStats[topic] = (topicStats[topic] || 0) + 1;
  });

  return {
    ...profile,
    answerMode: selectedAnswerMode,
    readingSpeed: selectedReadingSpeed,
    questionPatterns: {
      ...profile.questionPatterns,
      [pattern]: (profile.questionPatterns[pattern] || 0) + 1,
    },
    topicStats,
  };
};

const stripMarkdownForSpeech = (text) =>
  text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_#>-]/g, ' ')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

function App() {
  const [file, setFile] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [notes, setNotes] = useState(getStoredNotes);
  const [conversations, setConversations] = useState(getStoredConversations);
  const [learnerProfile, setLearnerProfile] = useState(getStoredLearnerProfile);
  const [activeNoteId, setActiveNoteId] = useState(() => localStorage.getItem(ACTIVE_NOTE_STORAGE_KEY) || '');
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState(null);
  const [voiceSpeed, setVoiceSpeed] = useState(() => {
    const savedVoiceSpeed = localStorage.getItem(VOICE_SPEED_STORAGE_KEY);
    return VOICE_SPEED_RATES[savedVoiceSpeed] ? savedVoiceSpeed : 'normal';
  });
  const messagesEndRef = useRef(null);
  const recognitionRef = useRef(null);
  const speechSynthesisRef = useRef(
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null,
  );
  const activeNote = notes.find((note) => String(note.id) === String(activeNoteId)) || null;
  const messages = activeNote ? conversations[activeNote.id] || [] : [];
  const speechRecognitionSupported =
    typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
  const speechSynthesisSupported = Boolean(speechSynthesisRef.current);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
  }, [notes]);

  useEffect(() => {
    localStorage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(conversations));
  }, [conversations]);

  useEffect(() => {
    localStorage.setItem(LEARNER_PROFILE_STORAGE_KEY, JSON.stringify(learnerProfile));
  }, [learnerProfile]);

  useEffect(() => {
    localStorage.setItem(VOICE_SPEED_STORAGE_KEY, voiceSpeed);
  }, [voiceSpeed]);

  useEffect(() => {
    if (speechSynthesisRef.current) {
      speechSynthesisRef.current.cancel();
      setSpeakingMessageId(null);
    }
  }, [voiceSpeed]);

  useEffect(() => {
    if (activeNoteId) {
      localStorage.setItem(ACTIVE_NOTE_STORAGE_KEY, activeNoteId);
    } else {
      localStorage.removeItem(ACTIVE_NOTE_STORAGE_KEY);
    }
  }, [activeNoteId]);

  useEffect(() => {
    if (notes.length === 0) {
      if (activeNoteId) {
        setActiveNoteId('');
      }
      return;
    }

    const hasActiveNote = notes.some((note) => String(note.id) === String(activeNoteId));
    if (!hasActiveNote) {
      setActiveNoteId(String(notes[notes.length - 1].id));
    }
  }, [notes, activeNoteId]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      if (speechSynthesisRef.current) {
        speechSynthesisRef.current.cancel();
      }
    };
  }, []);

  const historyItems = notes
    .map((note) => {
      const noteMessages = conversations[note.id] || [];
      const latestUserMessage = [...noteMessages].reverse().find((message) => message.role === 'user');
      return {
        id: note.id,
        name: note.name,
        preview: latestUserMessage?.content || 'Saved locally. Ask again anytime.',
      };
    })
    .reverse();

  const weakTopics = Object.entries(learnerProfile.topicStats)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([topic]) => topic);

  const favoriteQuestionPattern =
    Object.entries(learnerProfile.questionPatterns).sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';

  const handleFileChange = (e) => {
    const selected = e.target.files[0];
    if (selected) {
      setFile(selected);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);

    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) {
      setFile(droppedFile);
    }
  };

  const handleUpload = async () => {
    if (!file) return;

    setIsUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await axios.post('http://localhost:3001/api/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      const noteId = Date.now();
      setNotes((prev) => [
        ...prev,
        {
          id: noteId,
          name: file.name,
          content: response.data.content || '',
        },
      ]);
      setConversations((prev) => ({ ...prev, [noteId]: prev[noteId] || [] }));
      setActiveNoteId(String(noteId));
      setFile(null);
    } catch (error) {
      console.error('Upload failed:', error);
      alert('Upload failed: ' + (error.response?.data?.error || error.message));
    } finally {
      setIsUploading(false);
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!input.trim() || !activeNote) return;

    const userMsg = input.trim();
    const updatedProfile = buildUpdatedProfile(
      learnerProfile,
      userMsg,
      learnerProfile.answerMode,
      learnerProfile.readingSpeed,
    );
    const updatedWeakTopics = Object.entries(updatedProfile.topicStats)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([topic]) => topic);
    const updatedFavoriteQuestionPattern =
      Object.entries(updatedProfile.questionPatterns).sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';

    setInput('');
    setLearnerProfile(updatedProfile);
    setConversations((prev) => ({
      ...prev,
      [activeNote.id]: [...(prev[activeNote.id] || []), { role: 'user', content: userMsg }],
    }));

    if (!activeNote.content?.trim()) {
      setConversations((prev) => ({
        ...prev,
        [activeNote.id]: [
          ...(prev[activeNote.id] || []),
          {
            role: 'ai',
            content: 'This note no longer has saved content. Please upload this file again once to restore answers.',
          },
        ],
      }));
      return;
    }

    setIsTyping(true);

    try {
      const response = await axios.post('http://localhost:3001/api/ask', {
        question: userMsg,
        noteContent: activeNote.content,
        personalization: {
          answerMode: updatedProfile.answerMode,
          readingSpeed: updatedProfile.readingSpeed,
          weakTopics: updatedWeakTopics,
          favoriteQuestionPattern: updatedFavoriteQuestionPattern,
        },
      });

      setConversations((prev) => ({
        ...prev,
        [activeNote.id]: [...(prev[activeNote.id] || []), { role: 'ai', content: response.data.answer }],
      }));
    } catch (error) {
      console.error('Ask failed:', error);
      setConversations((prev) => ({
        ...prev,
        [activeNote.id]: [
          ...(prev[activeNote.id] || []),
          {
            role: 'ai',
            content: `Error: ${error.response?.data?.error || 'Unable to get answer.'}`,
          },
        ],
      }));
    } finally {
      setIsTyping(false);
    }
  };

  const handleDeleteHistoryItem = (noteId) => {
    setNotes((prev) => prev.filter((note) => note.id !== noteId));
    setConversations((prev) => {
      const updatedConversations = { ...prev };
      delete updatedConversations[noteId];
      return updatedConversations;
    });

    if (String(noteId) === String(activeNoteId)) {
      setActiveNoteId('');
    }
  };

  const handleVoiceInput = () => {
    if (!speechRecognitionSupported) {
      alert('Voice input is not supported in this browser.');
      return;
    }

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const SpeechRecognitionApi = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognitionApi();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      recognitionRef.current = recognition;
      setIsListening(true);
    };

    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0]?.transcript || '')
        .join(' ')
        .trim();

      setInput(transcript);
    };

    recognition.onerror = () => {
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
    };

    recognition.start();
  };

  const handleSpeakMessage = (messageId, content) => {
    if (!speechSynthesisSupported) {
      alert('Voice playback is not supported in this browser.');
      return;
    }

    if (speakingMessageId === messageId) {
      speechSynthesisRef.current.cancel();
      setSpeakingMessageId(null);
      return;
    }

    speechSynthesisRef.current.cancel();

    const utterance = new SpeechSynthesisUtterance(stripMarkdownForSpeech(content));
    utterance.lang = 'en-US';
    utterance.rate = VOICE_SPEED_RATES[voiceSpeed] || VOICE_SPEED_RATES.normal;
    utterance.onend = () => setSpeakingMessageId(null);
    utterance.onerror = () => setSpeakingMessageId(null);

    setSpeakingMessageId(messageId);
    speechSynthesisRef.current.speak(utterance);
  };

  const renderMessageContent = (message) => {
    if (message.role === 'ai') {
      return (
        <ReactMarkdown
          components={{
            h1: ({ node, ...props }) => <h1 className="ai-heading ai-heading-1" {...props} />,
            h2: ({ node, ...props }) => <h2 className="ai-heading ai-heading-2" {...props} />,
            h3: ({ node, ...props }) => <h3 className="ai-heading ai-heading-3" {...props} />,
            p: ({ node, ...props }) => <p className="ai-paragraph" {...props} />,
            ul: ({ node, ...props }) => <ul className="ai-list" {...props} />,
            ol: ({ node, ...props }) => <ol className="ai-list ai-list-ordered" {...props} />,
            li: ({ node, ...props }) => <li className="ai-list-item" {...props} />,
            strong: ({ node, ...props }) => <strong className="ai-strong" {...props} />,
          }}
        >
          {message.content}
        </ReactMarkdown>
      );
    }

    return message.content;
  };

  return (
    <div className="auth-container">
      {/* Sidebar for Document Uploads */}
      <aside className="sidebar">
        <div className="brand">
          <Sparkles size={28} />
          Notebook LLM
        </div>

        <div className="upload-section">
          <h3 style={{ marginBottom: '1rem', fontSize: '1rem', color: 'var(--text-muted)' }}>
            UPLOAD NOTES
          </h3>
          
          <label
            className={`upload-box ${isDragging ? 'dragging' : ''}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <Upload size={32} />
            <p style={{ fontWeight: 500 }}>
              {file ? file.name : "Drop PDF or Text here"}
            </p>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              or click to browse
            </p>
            <input type="file" accept=".pdf,.txt,.md" onChange={handleFileChange} />
          </label>

          {file && (
            <button 
              className="btn-upload" 
              onClick={handleUpload}
              disabled={isUploading}
              style={{ marginTop: '1rem' }}
            >
              {isUploading ? (
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                  <Loader2 className="spinner" size={18} /> Processing...
                </span>
              ) : 'Upload Document'}
            </button>
          )}
        </div>

        <div className="history-section">
          <h3 style={{ marginBottom: '1rem', fontSize: '1rem', color: 'var(--text-muted)' }}>
            HISTORY
          </h3>
          <div className="history-list">
            {historyItems.length === 0 ? (
              <p className="history-empty">
                No file history yet.
              </p>
            ) : (
              historyItems.map((item) => (
                <div
                  key={item.id}
                  className={`history-item ${String(item.id) === String(activeNoteId) ? 'active' : ''}`}
                  onClick={() => setActiveNoteId(String(item.id))}
                >
                  <History size={16} style={{ color: 'var(--text-muted)' }} />
                  <div className="history-item-copy">
                    <strong>{item.name}</strong>
                    <p>{item.preview}</p>
                  </div>
                  <button
                    type="button"
                    className="history-delete"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteHistoryItem(item.id);
                    }}
                    aria-label={`Delete ${item.name}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </aside>

      {/* Main Chat Interface */}
      <main className="main-content">
        <div className="chat-container">
          {messages.length === 0 ? (
            <div className="empty-state">
              <Bot size={64} style={{ color: 'var(--primary)', opacity: 0.8 }} />
              <h2>Hello! I'm your Notebook Assistant</h2>
              <p>{activeNote ? `Ask me anything about ${activeNote.name}.` : 'Upload your notes on the left, then ask me anything about them.'}</p>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <div key={idx} className={`message ${msg.role}`}>
                <div className="avatar">
                  {msg.role === 'user' ? <User size={20} color="white" /> : <Bot size={20} color="white" />}
                </div>
                <div className="message-body">
                <div className="message-content">
                  {renderMessageContent(msg)}
                </div>
                  {msg.role === 'ai' && (
                    <button
                      type="button"
                      className={`voice-reply-btn ${speakingMessageId === `${activeNote?.id}-${idx}` ? 'active' : ''}`}
                      onClick={() => handleSpeakMessage(`${activeNote?.id}-${idx}`, msg.content)}
                      aria-label={speakingMessageId === `${activeNote?.id}-${idx}` ? 'Stop voice playback' : 'Play voice reply'}
                    >
                      {speakingMessageId === `${activeNote?.id}-${idx}` ? <Square size={16} /> : <Volume2 size={16} />}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
          
          {isTyping && (
            <div className="message ai">
              <div className="avatar">
                 <Bot size={20} color="white" />
              </div>
              <div className="message-content" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Loader2 className="spinner" size={16} /> Searching notes...
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="input-area">
          <form className="input-box" onSubmit={handleSendMessage}>
            <input 
              type="text" 
              placeholder={notes.length === 0 ? "Upload notes to start asking questions..." : activeNote ? `Ask a question about ${activeNote.name}...` : "Select a file from history to continue chatting..."} 
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={!activeNote || isTyping}
            />
            <select
              className="voice-speed-select"
              value={voiceSpeed}
              onChange={(e) => setVoiceSpeed(e.target.value)}
              aria-label="Voice speed"
              title="Choose voice speed"
            >
              <option value="slow">Slow</option>
              <option value="normal">Normal</option>
              <option value="fast">Fast</option>
            </select>
            <button
              type="button"
              className={`voice-input-btn ${isListening ? 'active' : ''}`}
              onClick={handleVoiceInput}
              disabled={!activeNote || isTyping || !speechRecognitionSupported}
              aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              title={speechRecognitionSupported ? 'Speak your question' : 'Voice input not supported'}
            >
              {isListening ? <Square size={18} /> : <Mic size={18} />}
            </button>
            <button type="submit" disabled={!input.trim() || !activeNote || isTyping}>
              <Send size={20} />
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}

export default App;
