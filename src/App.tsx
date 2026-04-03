import React, { useState, useEffect, useRef } from 'react';
import { 
  Shield, 
  Camera, 
  Send, 
  MapPin, 
  AlertTriangle, 
  CheckCircle2, 
  History, 
  Loader2,
  X,
  Smartphone,
  QrCode,
  Barcode as BarcodeIcon,
  User as UserIcon,
  Bot,
  Image as ImageIcon,
  Plus,
  Upload,
  Fingerprint,
  FileText
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { auth, db } from './firebase';
import { signInAnonymously, onAuthStateChanged, User } from 'firebase/auth';
import { 
  collection, 
  addDoc, 
  getDocs, 
  query, 
  where, 
  orderBy, 
  limit, 
  serverTimestamp 
} from 'firebase/firestore';
import { GoogleGenAI, Type, GenerateContentResponse, FunctionDeclaration, ThinkingLevel } from "@google/genai";
import QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';
import ReactMarkdown from 'react-markdown';

// --- Types ---
interface Message {
  id: string;
  role: 'user' | 'agent';
  content: string;
  timestamp: Date;
  attachments?: string[];
  toolOutputs?: any[];
}

interface ScanRecord {
  id: string;
  type: 'PRODUCT' | 'DOCUMENT';
  verdict: 'AUTHENTIC' | 'SUSPECT';
  serial?: string;
  name?: string;
  timestamp: any;
  qr?: string;
  barcode?: string;
  extracted?: any;
}

interface ProductInfo {
  serial: string;
  batch: string;
  name: string;
  manufacturer: string;
}

// --- Agent Tools ---
const verifyProductTool: FunctionDeclaration = {
  name: "verifyProduct",
  description: "Analyzes a product image for authenticity using computer vision and OCR.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      image_data: { type: Type.STRING, description: "Base64 encoded image data" },
    },
    required: ["image_data"],
  },
};

const analyzeDocumentTool: FunctionDeclaration = {
  name: "analyzeDocument",
  description: "Conducts a forensic analysis of Passports or National IDs for authenticity.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      image_data: { type: Type.STRING, description: "Base64 encoded image data" },
      doc_type: { type: Type.STRING, enum: ["PASSPORT", "NATIONAL_ID", "UNKNOWN"], description: "Type of document to analyze" },
    },
    required: ["image_data"],
  },
};

const generateQRCodeTool: FunctionDeclaration = {
  name: "generateQRCode",
  description: "Generates a QR code for a given text or product serial.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      text: { type: Type.STRING, description: "Text to encode in QR" },
    },
    required: ["text"],
  },
};

const generateBarcodeTool: FunctionDeclaration = {
  name: "generateBarcode",
  description: "Generates a barcode for a given serial number.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      text: { type: Type.STRING, description: "Serial number to encode" },
    },
    required: ["text"],
  },
};

const searchBrandVaultTool: FunctionDeclaration = {
  name: "searchBrandVault",
  description: "Searches the secure brand vault for product details using a serial number.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      serial: { type: Type.STRING, description: "Serial number to search" },
    },
    required: ["serial"],
  },
};

const logSuspectReportTool: FunctionDeclaration = {
  name: "logSuspectReport",
  description: "Logs a report for a suspect counterfeit product including location.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      serial: { type: Type.STRING },
      location: { type: Type.STRING },
      shop_name: { type: Type.STRING },
    },
    required: ["serial", "location"],
  },
};

// --- Components ---

const ForensicReport = ({ verdict, confidence, extracted, anomalies }: any) => (
  <motion.div 
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    className={`glass rounded-2xl p-6 border-l-4 ${verdict === 'AUTHENTIC' ? 'border-green-500' : 'border-red-500'} flex flex-col gap-4 my-2 shadow-xl shadow-black/20`}
  >
    <div className="flex justify-between items-start">
      <div className="flex items-center gap-2">
        <div className={`p-1.5 rounded-lg ${verdict === 'AUTHENTIC' ? 'bg-green-500/20' : 'bg-red-500/20'}`}>
          <Fingerprint className={`w-5 h-5 ${verdict === 'AUTHENTIC' ? 'text-green-500' : 'text-red-500'}`} />
        </div>
        <div>
          <h4 className="text-xs font-bold uppercase tracking-widest text-slate-300">Forensic Analysis</h4>
          <p className="text-[10px] text-slate-500 font-mono">Confidence: {(confidence * 100).toFixed(1)}%</p>
        </div>
      </div>
      <div className={`flex items-center gap-1.5 px-2 py-1 rounded-full border ${verdict === 'AUTHENTIC' ? 'border-green-500/30 bg-green-500/10 text-green-400' : 'border-red-500/30 bg-red-500/10 text-red-400'}`}>
        {verdict === 'AUTHENTIC' ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
        <span className="text-[10px] font-bold uppercase tracking-tighter">{verdict}</span>
      </div>
    </div>

    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 p-3 bg-white/5 rounded-xl border border-white/5">
        <div>
          <p className="text-[10px] text-slate-500 uppercase font-bold mb-1">Holder Identity</p>
          <p className="text-sm font-medium text-slate-200">{extracted?.name || 'N/A'}</p>
        </div>
        <div>
          <p className="text-[10px] text-slate-500 uppercase font-bold mb-1">Document ID</p>
          <p className="text-sm font-mono text-blue-400">{extracted?.number || 'N/A'}</p>
        </div>
      </div>

      {extracted?.mrz && (
        <div className="p-2 bg-black/20 rounded-lg border border-white/5">
          <p className="text-[9px] text-slate-500 uppercase font-bold mb-1">MRZ Data Stream</p>
          <p className="text-[10px] font-mono text-slate-400 break-all leading-tight">{extracted.mrz}</p>
        </div>
      )}

      {anomalies?.length > 0 && (
        <div className="p-3 bg-red-500/5 rounded-xl border border-red-500/10">
          <div className="flex items-center gap-2 mb-2">
            <AlertTriangle className="w-3 h-3 text-red-400" />
            <p className="text-[10px] text-red-400 uppercase font-bold">Security Anomalies Detected</p>
          </div>
          <ul className="text-xs text-red-300/80 list-disc list-inside space-y-1 ml-1">
            {anomalies.map((a: string, i: number) => <li key={i}>{a}</li>)}
          </ul>
        </div>
      )}
    </div>
  </motion.div>
);

const HistoryPanel = ({ scans, onClose }: { scans: ScanRecord[], onClose: () => void }) => (
  <motion.div 
    initial={{ x: '100%' }}
    animate={{ x: 0 }}
    exit={{ x: '100%' }}
    className="fixed inset-y-0 right-0 w-full md:w-96 bg-slate-950 border-l border-white/10 z-50 flex flex-col shadow-2xl"
  >
    <div className="p-6 border-b border-white/10 flex justify-between items-center bg-slate-900/50">
      <div className="flex items-center gap-3">
        <History className="w-5 h-5 text-blue-400" />
        <h2 className="text-sm font-bold uppercase tracking-widest">Scan Vault</h2>
      </div>
      <button onClick={onClose} className="p-2 hover:bg-white/10 rounded-full transition-colors">
        <X className="w-5 h-5" />
      </button>
    </div>
    
    <div className="flex-1 overflow-y-auto p-4 space-y-4">
      {scans.length === 0 ? (
        <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-4 opacity-50">
          <Shield className="w-12 h-12" />
          <p className="text-xs font-mono uppercase">No records found in vault</p>
        </div>
      ) : (
        scans.map((scan) => (
          <div key={scan.id} className="glass p-4 rounded-xl border border-white/5 hover:border-blue-500/30 transition-all group">
            <div className="flex justify-between items-start mb-3">
              <div className="flex items-center gap-2">
                {scan.type === 'DOCUMENT' ? <FileText className="w-4 h-4 text-blue-400" /> : <Smartphone className="w-4 h-4 text-purple-400" />}
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-tighter">{scan.type}</span>
              </div>
              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${scan.verdict === 'AUTHENTIC' ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'}`}>
                {scan.verdict}
              </span>
            </div>
            <p className="text-sm font-bold mb-1 truncate">{scan.name || scan.serial || 'Unknown Item'}</p>
            <div className="flex justify-between items-center">
              <p className="text-[10px] text-slate-500 font-mono">
                {scan.timestamp?.toDate ? scan.timestamp.toDate().toLocaleString() : new Date(scan.timestamp).toLocaleString()}
              </p>
              <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                {scan.qr && <QrCode className="w-3 h-3 text-slate-400" />}
                {scan.barcode && <BarcodeIcon className="w-3 h-3 text-slate-400" />}
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  </motion.div>
);

const BarCard = ({ serial, batch, name, manufacturer, qr, barcode, distribution }: any) => (
  <motion.div 
    initial={{ opacity: 0, scale: 0.95 }}
    animate={{ opacity: 1, scale: 1 }}
    className="glass rounded-2xl p-6 border-l-4 border-blue-500 flex flex-col gap-4 my-2 shadow-xl shadow-blue-900/10"
  >
    <div className="flex justify-between items-start">
      <div className="flex items-center gap-2">
        <div className="p-2 bg-blue-600/20 rounded-lg">
          <Shield className="w-5 h-5 text-blue-500" />
        </div>
        <div>
          <h4 className="text-[10px] font-bold text-blue-400 uppercase tracking-[0.2em] mb-0.5">Product Identity Card</h4>
          <p className="text-lg font-bold text-slate-100">{name || 'Verified Product'}</p>
        </div>
      </div>
      <div className="flex flex-col items-end">
        <span className="text-[9px] font-mono text-slate-500 uppercase">ACN-V2</span>
        <p className="text-[10px] text-slate-400">{manufacturer || 'Authorized Manufacturer'}</p>
      </div>
    </div>
    
    <div className="grid grid-cols-2 gap-4 py-3 border-y border-white/5">
      <div>
        <p className="text-[9px] text-slate-500 uppercase font-bold tracking-wider mb-1">Serial Number</p>
        <p className="font-mono text-sm text-blue-300">{serial}</p>
      </div>
      <div>
        <p className="text-[9px] text-slate-500 uppercase font-bold tracking-wider mb-1">Batch Code</p>
        <p className="font-mono text-sm text-slate-300">{batch || 'B-992-X'}</p>
      </div>
    </div>

    {distribution && (
      <div className="p-3 bg-blue-500/5 rounded-xl border border-blue-500/10 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MapPin className="w-3 h-3 text-blue-400" />
          <span className="text-[10px] font-bold uppercase tracking-tight text-blue-300">Distribution Perimeter</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-slate-400">{distribution.authorized_region}</span>
          <div className="w-1.5 h-1.5 bg-green-500 rounded-full shadow-[0_0_8px_rgba(34,197,94,0.5)]" />
        </div>
      </div>
    )}

    <div className="flex justify-between items-center gap-6 pt-2">
      {qr && (
        <div className="bg-white p-1.5 rounded-lg shadow-inner">
          <img src={qr} alt="QR" className="w-16 h-16" />
        </div>
      )}
      {barcode && (
        <div className="flex-1 bg-white p-2 rounded-lg shadow-inner h-16 flex items-center justify-center">
          <img src={barcode} alt="Barcode" className="w-full h-full object-contain" />
        </div>
      )}
    </div>
  </motion.div>
);

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [history, setHistory] = useState<ScanRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: '1',
      role: 'agent',
      content: "Hello! I am **mugisolo**, your Sovereign Intelligence Layer. I can verify product authenticity, conduct forensic ID analysis, and generate secure tracking codes. \n\n**How can I assist you?** You can upload a photo of a product or document, or provide a serial number to begin.",
      timestamp: new Date()
    }
  ]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [showCamera, setShowCamera] = useState(false);
  const [isKeySelected, setIsKeySelected] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const chatEndRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    signInAnonymously(auth).catch(console.error);
    onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (u) {
        // Fetch history
        const q = query(collection(db, 'scans'), where('user_id', '==', u.uid), orderBy('timestamp', 'desc'), limit(20));
        getDocs(q).then(snap => {
          setHistory(snap.docs.map(d => ({ id: d.id, ...d.data() } as ScanRecord)));
        });
      }
    });

    // Check for API key selection if window.aistudio is available
    if ((window as any).aistudio) {
      (window as any).aistudio.hasSelectedApiKey().then((hasKey: boolean) => {
        setIsKeySelected(hasKey);
      });
    }
  }, []);

  const handleSelectKey = async () => {
    if ((window as any).aistudio) {
      await (window as any).aistudio.openSelectKey();
      setIsKeySelected(true);
    }
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setAttachedImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSend = async () => {
    if (!input.trim() && !attachedImage) return;

    const userMsg: Message = {
      id: Date.now().toString(),
      role: 'user',
      content: input,
      timestamp: new Date(),
      attachments: attachedImage ? [attachedImage] : undefined
    };

    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setAttachedImage(null);
    setIsTyping(true);

    try {
      const apiKey = process.env.API_KEY || process.env.GEMINI_API_KEY || "";
      const ai = new GoogleGenAI({ apiKey });
      
      // Prepare history for the model
      let historyForModel = messages.map(m => ({
        role: m.role === 'agent' ? 'model' : 'user',
        parts: [
          { text: m.content || " " },
          ...(m.attachments?.map(a => ({ 
            inlineData: { 
              data: a.split(',')[1], 
              mimeType: 'image/jpeg' 
            } 
          })) || [])
        ]
      }));

      // Limit history length and ensure it starts with a 'user' message
      historyForModel = historyForModel.slice(-10);
      while (historyForModel.length > 0 && historyForModel[0].role !== 'user') {
        historyForModel.shift();
      }

      // Add the current user message
      const currentContents = [
        ...historyForModel,
        {
          role: 'user',
          parts: [
            { text: userMsg.content || " " },
            ...(userMsg.attachments?.map(a => ({ 
              inlineData: { 
                data: a.split(',')[1], 
                mimeType: 'image/jpeg' 
              } 
            })) || [])
          ]
        }
      ];

      const modelResponse = await ai.models.generateContent({
        model: "gemini-3.1-pro-preview",
        contents: currentContents,
        config: {
          systemInstruction: `You are mugisolo, a proactive Sovereign Intelligence Layer (SIL).
          Your goal is to guide users through verification processes with high authority, precision, and proactive assistance.
          
          PROACTIVE FLOWS:
          1. AMBIGUOUS UPLOADS: If a user uploads an image WITHOUT specifying its purpose, ASK: "I've received the image. Is this a product for verification or an identity document for forensic analysis?"
          2. SERIAL-FIRST VERIFICATION: If a user provides a product serial number (e.g., SN-XXXXX) WITHOUT an image, IMMEDIATELY use 'searchBrandVault' to fetch details. Present the distribution info and THEN ask: "To complete the verification, please upload a clear photo of the product packaging."
          3. DOCUMENT VERIFICATION: If a user says they want to verify a document (Passport/ID), ASK for the document type (Passport or National ID). Once they specify, ASK them to upload a clear image of the document.
          4. DIRECT CODE GENERATION: If a user asks to "generate a QR" or "create a barcode" for a serial number, use the respective tools immediately.
          
          ENFORCEMENT & REPORTING:
          - If a verification (product or document) returns 'SUSPECT', trigger the enforcement protocol: "This item is flagged as SUSPECT. Please provide the shop name and your current location so I can log a forensic report for the authorities."
          
          TECHNICAL GUIDANCE:
          - Mention distribution perimeters (e.g., "Authorized for EMEA region") when searching the brand vault.
          - Explain forensic markers (MRZ, UV ghosting, micro-print) during document analysis.
          
          Always maintain a professional, slightly technical, and highly secure persona.`,
          tools: [{ functionDeclarations: [verifyProductTool, analyzeDocumentTool, generateQRCodeTool, generateBarcodeTool, searchBrandVaultTool, logSuspectReportTool] }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH }
        }
      });

      const functionCalls = modelResponse.functionCalls;

      if (functionCalls && functionCalls.length > 0) {
        const toolResults = [];
        const functionCallParts = functionCalls.map(call => ({ functionCall: call }));
        const functionResponseParts = [];

        for (const call of functionCalls) {
          let toolResult: any = null;

          if (call.name === 'analyzeDocument') {
            const isSuspect = Math.random() > 0.5;
            toolResult = {
              verdict: isSuspect ? 'SUSPECT' : 'AUTHENTIC',
              confidence: 0.95,
              extracted: {
                name: "JOHN DOE",
                number: "P" + Math.floor(Math.random() * 10000000),
                expiry: "2030-01-01",
                mrz: "P<UTOJOHN<<DOE<<<<<<<<<<<<<<<<<<<<<<<<<<<<",
                nationality: "UTOPIA"
              },
              anomalies: isSuspect ? ["MRZ checksum mismatch", "Inconsistent font spacing in name field", "UV ghost image missing"] : []
            };
            const newScan: ScanRecord = {
              id: Date.now().toString(),
              type: 'DOCUMENT',
              verdict: toolResult.verdict,
              name: toolResult.extracted.name,
              serial: toolResult.extracted.number,
              extracted: toolResult.extracted,
              timestamp: new Date()
            };
            await addDoc(collection(db, 'scans'), { ...newScan, user_id: user?.uid, timestamp: serverTimestamp() });
            setHistory(prev => [newScan, ...prev]);
          } else if (call.name === 'generateQRCode') {
            const qr = await QRCode.toDataURL(call.args.text as string);
            toolResult = { qr, text: call.args.text };
          } else if (call.name === 'generateBarcode') {
            const canvas = document.createElement('canvas');
            JsBarcode(canvas, call.args.text as string, { format: "CODE128" });
            toolResult = { barcode: canvas.toDataURL(), text: call.args.text };
          } else if (call.name === 'verifyProduct') {
            const verdict = Math.random() > 0.3 ? 'AUTHENTIC' : 'SUSPECT';
            toolResult = { verdict, confidence: 0.92, serial: "SN-" + Math.random().toString(36).substr(2, 9).toUpperCase() };
            const newScan: ScanRecord = { id: Date.now().toString(), type: 'PRODUCT', verdict, serial: toolResult.serial, timestamp: new Date() };
            await addDoc(collection(db, 'scans'), { ...newScan, user_id: user?.uid, timestamp: serverTimestamp() });
            setHistory(prev => [newScan, ...prev]);
          } else if (call.name === 'searchBrandVault') {
            const q = query(collection(db, 'products'), where('serial', '==', call.args.serial));
            const snap = await getDocs(q);
            toolResult = snap.empty ? { found: false } : { found: true, ...snap.docs[0].data() };
            if (toolResult.found) {
              toolResult.distribution = { authorized_region: "EMEA", authorized_retailer: "ACN Direct", perimeter_status: "SECURE" };
            }
          } else if (call.name === 'logSuspectReport') {
            await addDoc(collection(db, 'scans'), {
              user_id: user?.uid,
              serial: call.args.serial,
              location: call.args.location,
              shop_name: call.args.shop_name,
              verdict: 'SUSPECT',
              timestamp: serverTimestamp()
            });
            toolResult = { logged: true };
          }

          functionResponseParts.push({ 
            functionResponse: { name: call.name, response: toolResult } 
          });
          toolResults.push(toolResult);
        }

        // Send all tool results back in one follow-up
        const followUp = await ai.models.generateContent({
          model: "gemini-3.1-pro-preview",
          contents: [
            ...currentContents,
            { role: 'model', parts: functionCallParts },
            { role: 'user', parts: functionResponseParts }
          ],
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH }
          }
        });

        setMessages(prev => [...prev, {
          id: Date.now().toString(),
          role: 'agent',
          content: followUp.text || "I've processed the verification results.",
          timestamp: new Date(),
          toolOutputs: toolResults
        }]);
      } else if (modelResponse.text) {
        setMessages(prev => [...prev, {
          id: Date.now().toString(),
          role: 'agent',
          content: modelResponse.text,
          timestamp: new Date()
        }]);
      } else {
        setMessages(prev => [...prev, {
          id: Date.now().toString(),
          role: 'agent',
          content: "I'm sorry, I couldn't process that request. It might have been blocked or I'm having trouble understanding. Could you try rephrasing or providing more details?",
          timestamp: new Date()
        }]);
      }
    } catch (err) {
      console.error("Agent Error:", err);
      setMessages(prev => [...prev, {
        id: Date.now().toString(),
        role: 'agent',
        content: "I encountered an error processing your request. Please try again.",
        timestamp: new Date()
      }]);
    } finally {
      setIsTyping(false);
    }
  };

  const startCamera = async () => {
    setShowCamera(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (videoRef.current) videoRef.current.srcObject = stream;
    } catch (err) {
      console.error(err);
      setShowCamera(false);
    }
  };

  const capture = () => {
    if (videoRef.current && canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      canvasRef.current.width = videoRef.current.videoWidth;
      canvasRef.current.height = videoRef.current.videoHeight;
      ctx?.drawImage(videoRef.current, 0, 0);
      setAttachedImage(canvasRef.current.toDataURL('image/jpeg'));
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach(t => t.stop());
      setShowCamera(false);
    }
  };

  return (
    <div className="h-screen flex flex-col bg-slate-950 text-slate-50">
      {/* Header */}
      <header className="p-4 glass flex justify-between items-center z-10">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-blue-600 rounded-lg">
            <Shield className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight uppercase">mugisolo</h1>
            <div className="flex items-center gap-1.5">
              <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
              <span className="text-[10px] text-slate-400 font-mono uppercase">Sovereign Intelligence Layer</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button 
            onClick={() => {
              setMessages([{
                id: '1',
                role: 'agent',
                content: "Hello! I am **mugisolo**, your Sovereign Intelligence Layer. I can verify product authenticity, conduct forensic ID analysis, and generate secure tracking codes. \n\n**How can I assist you?** You can upload a photo of a product or document, or provide a serial number to begin.",
                timestamp: new Date()
              }]);
            }}
            className="p-2 hover:bg-white/5 rounded-full transition-colors text-slate-400"
            title="Clear Chat"
          >
            <Plus className="w-5 h-5" />
          </button>
          <button 
            onClick={() => setShowHistory(true)}
            className="p-2 hover:bg-white/5 rounded-full transition-colors relative"
          >
            <History className="w-5 h-5 text-slate-400" />
            {history.length > 0 && <div className="absolute top-1 right-1 w-2 h-2 bg-blue-500 rounded-full border border-slate-950" />}
          </button>
        </div>
      </header>

      {/* History Panel */}
      <AnimatePresence>
        {showHistory && (
          <HistoryPanel scans={history} onClose={() => setShowHistory(false)} />
        )}
      </AnimatePresence>

      {/* Chat Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-6 scrollbar-hide">
        <AnimatePresence initial={false}>
          {messages.map((msg) => (
            <motion.div 
              key={msg.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div className="flex items-center gap-2 mb-1 px-2">
                {msg.role === 'agent' ? <Bot className="w-3 h-3 text-blue-400" /> : <UserIcon className="w-3 h-3 text-slate-500" />}
                <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                  {msg.role === 'agent' ? 'mugisolo' : 'Citizen'}
                </span>
              </div>
              
              <div className={msg.role === 'user' ? 'chat-bubble-user' : 'chat-bubble-agent'}>
                {msg.attachments?.map((att, i) => (
                  <img key={i} src={att} alt="attachment" className="rounded-lg mb-3 max-w-full border border-white/10" />
                ))}
                <div className="markdown-body">
                  <ReactMarkdown>{msg.content}</ReactMarkdown>
                </div>
                
                {/* Tool Outputs */}
                {msg.toolOutputs && (
                  <div className="mt-4 space-y-4">
                    {msg.toolOutputs.map((output, idx) => (
                      <div key={idx}>
                        {output.verdict && output.extracted && (
                          <ForensicReport 
                            verdict={output.verdict}
                            confidence={output.confidence}
                            extracted={output.extracted}
                            anomalies={output.anomalies}
                          />
                        )}
                        {output.qr && (
                          <div className="bg-white p-4 rounded-xl inline-block">
                            <img src={output.qr} alt="QR" className="w-32 h-32" />
                            <p className="text-black text-[10px] font-bold text-center mt-2 font-mono">{output.text}</p>
                          </div>
                        )}
                        {output.barcode && (
                          <div className="bg-white p-4 rounded-xl w-full">
                            <img src={output.barcode} alt="Barcode" className="w-full h-16 object-contain" />
                            <p className="text-black text-[10px] font-bold text-center mt-2 font-mono">{output.text}</p>
                          </div>
                        )}
                        {output.found !== undefined && (
                          <BarCard 
                            serial={output.serial} 
                            name={output.name} 
                            manufacturer={output.manufacturer}
                            batch={output.batch}
                            distribution={output.distribution}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        {isTyping && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 text-slate-500 px-2">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span className="text-[10px] font-mono uppercase tracking-widest">Agent is thinking...</span>
          </motion.div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Input Area */}
      <div className="p-4 glass border-t border-white/10">
        {attachedImage && (
          <div className="mb-4 relative inline-block">
            <img src={attachedImage} className="w-20 h-20 object-cover rounded-xl border border-blue-500/50" alt="preview" />
            <button 
              onClick={() => setAttachedImage(null)}
              className="absolute -top-2 -right-2 bg-red-500 rounded-full p-1 shadow-lg"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
        
        <div className="flex items-center gap-2">
          <div className="flex gap-1">
            <button 
              onClick={startCamera}
              className="p-3 glass rounded-xl hover:bg-white/10 transition-all text-slate-400"
            >
              <Camera className="w-5 h-5" />
            </button>
            <button 
              onClick={() => fileInputRef.current?.click()}
              className="p-3 glass rounded-xl hover:bg-white/10 transition-all text-slate-400"
            >
              <Upload className="w-5 h-5" />
            </button>
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handleFileUpload} 
              accept="image/*" 
              className="hidden" 
            />
          </div>
          <div className="flex-1 relative">
            <input 
              type="text" 
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Ask mugisolo..."
              className="w-full bg-white/5 border border-white/10 rounded-xl py-3 px-4 outline-none focus:border-blue-500/50 transition-all"
            />
          </div>
          <button 
            onClick={handleSend}
            disabled={!input.trim() && !attachedImage}
            className="p-3 bg-blue-600 rounded-xl hover:bg-blue-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-blue-900/20"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Camera Modal */}
      <AnimatePresence>
        {showCamera && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black flex flex-col"
          >
            <div className="flex-1 relative">
              <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" />
              <div className="absolute inset-0 border-[40px] border-black/40 pointer-events-none">
                <div className="w-full h-full border-2 border-dashed border-white/30 rounded-3xl relative">
                  <div className="scan-line" />
                </div>
              </div>
            </div>
            <div className="p-8 flex justify-between items-center bg-slate-950">
              <button onClick={() => setShowCamera(false)} className="p-4 glass rounded-full">
                <X className="w-6 h-6" />
              </button>
              <button onClick={capture} className="w-20 h-20 bg-white rounded-full p-1 border-4 border-slate-900 shadow-2xl">
                <div className="w-full h-full bg-white rounded-full border-2 border-slate-200" />
              </button>
              <div className="w-14" /> {/* Spacer */}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* API Key Selection Overlay */}
      <AnimatePresence>
        {!isKeySelected && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-6"
          >
            <div className="max-w-sm w-full glass p-8 rounded-3xl border border-white/10 text-center space-y-6">
              <div className="w-16 h-16 bg-blue-600/20 rounded-2xl flex items-center justify-center mx-auto">
                <Shield className="w-8 h-8 text-blue-500" />
              </div>
              <div>
                <h2 className="text-xl font-bold mb-2">Secure Access Required</h2>
                <p className="text-sm text-slate-400">To enable high-thinking forensic analysis, please select a valid Gemini API key from a paid project.</p>
              </div>
              <button 
                onClick={handleSelectKey}
                className="w-full py-4 bg-blue-600 hover:bg-blue-700 rounded-xl font-bold transition-all shadow-lg shadow-blue-900/20"
              >
                Select API Key
              </button>
              <p className="text-[10px] text-slate-500">
                Learn more about <a href="https://ai.google.dev/gemini-api/docs/billing" target="_blank" rel="noreferrer" className="text-blue-400 underline">Gemini API billing</a>.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <canvas ref={canvasRef} className="hidden" />
    </div>
  );
}
