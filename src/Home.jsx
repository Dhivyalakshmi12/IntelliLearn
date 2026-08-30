import { speak } from "./utils/speech";
import { useEffect, useState, useRef} from "react";
import './Home.css';
import { toast } from 'react-toastify';
import rec from './utils/speechRecognition';
import axios from "axios";
import {auth,db} from './firebase';
import {signOut} from "firebase/auth";
import {useNavigate } from "react-router-dom";
import {collection, addDoc, serverTimestamp, doc, getDoc, query, where, orderBy, getDocs} from "firebase/firestore";
import ReadingSpeedSelector from './components/ReadingSpeedSelector';
import QuizSection from './components/QuizSection';
import QuizResult from './components/QuizResult';
import SourcePreviewGrid from './components/SourcePreviewGrid';
import ThemeToggle from './components/ThemeToggle';
import { normalizeAnswer, randomCorrectPhrase, incorrectPhrase, scoreMessage } from './utils/quiz';
import { applyFemaleVoice } from './utils/voice';
import { matchHistoryTopic } from './utils/historyMatch';

function Home(){
    const cleanTextForSpeech = (text) => {
        if (!text) return "";

        return text
            .replace(/^\s*([*\-•]|\d+[.)]|[#>])\s*/gm, "")
            .replace(/[`*_#~>/]/g, "")
            .replace(/[^\p{L}\p{N}\s.,!?;:'()\n-]/gu, " ")
            .replace(/[ \t]+/g, " ")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
    };

    const [title, setTitle] = useState("");
    const [voiceStep, setVoiceStep] = useState("menu");
    const[explanation, setExplanation] = useState("");
    const [user, setUser] = useState(null);
    const[userName, setUserName] = useState("");
    const[history,setHistory]=useState([]);
    const [activeView, setActiveView] = useState("home");
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [selectedHistoryId, setSelectedHistoryId] = useState(null);
    const [retryCount, setRetryCount] = useState(0);
    const [readCompletionMessage, setReadCompletionMessage] = useState("");
    const [showQuestionBox, setShowQuestionBox] = useState(false);
    const [questionInput, setQuestionInput] = useState("");
    const questionInputRef = useRef(""); // mirrors questionInput synchronously, so voice callbacks never read a stale closure
    const navigate=useNavigate();
    const API_BASE_URL = "http://127.0.0.1:5000";
    const utteranceRef = useRef(null); //create the variable that will hold the utterance object,
    const lastPromptRef = useRef("");
    const listeningTimeoutRef = useRef(null);
    const speakIdRef = useRef(0); //identifies the current speech queue, so old queues can be dropped
    const keepAliveRef = useRef(null);
    const isPausedRef = useRef(false);
    const isListeningRef = useRef(false);
    const listenRetryRef = useRef(null);
    //initially null, when start is clicked,now all the 3 btns will have to access the object.
    const [speechStatus, setSpeechStatus] = useState("Stopped");
    const [isListening, setIsListening] = useState(false);
    const[qaMode,setQaMode]=useState(false);
    // Reading speed (SpeechSynthesis rate) chosen by the learner before playback starts.
    const readingRateRef = useRef(1.0);
    const [quizQuestions, setQuizQuestions] = useState([]);
    const quizQuestionsRef = useRef([]);
    const [quizIndex, setQuizIndex] = useState(0);
    const quizIndexRef = useRef(0);
    const [quizCorrectCount, setQuizCorrectCount] = useState(0);
    const quizCorrectCountRef = useRef(0);
    const [quizFeedback, setQuizFeedback] = useState("");
    const [quizScoreMessage, setQuizScoreMessage] = useState("");
    const hasGreetedRef = useRef(false);
    const [historyTopicInput, setHistoryTopicInput] = useState("");
    const [sources, setSources] = useState([]);
    const sourcesRef = useRef([]);
    const sourcesFetchedRef = useRef(false);
    const [selectedSources, setSelectedSources] = useState([]);
    const selectedSourcesRef = useRef([]);
    const searchIdRef = useRef(null);

    const clearKeepAlive = () => {
        if (keepAliveRef.current) {
            clearInterval(keepAliveRef.current);
            keepAliveRef.current = null;
        }
    };

    // Chrome stalls (and fires onend late) on long utterances, so the text is spoken
    // in small sentence sized chunks instead of one big block.
    const chunkText = (text) => {
        const clean = (text || "").trim();
        if (!clean) return [];

        const parts = clean.match(/[^.!?\n]+[.!?]*\s*|\n+/g) || [clean];
        const chunks = [];
        let current = "";

        parts.forEach((part) => {
            if (current.trim() && (current + part).length > 180) {
                chunks.push(current.trim());
                current = part;
            } else {
                current += part;
            }
        });

        if (current.trim()) chunks.push(current.trim());
        return chunks;
    };

    const speakWithCallback = (text, onEndCallback, rate = 1) => {
        const finish = () => {
            if (typeof onEndCallback === "function") {
                onEndCallback();
            }
        };

        if (typeof window === "undefined" || !window.speechSynthesis) {
            finish();
            return;
        }

        const chunks = chunkText(text);
        if (!chunks.length) {
            finish();
            return;
        }

        // Guards against a stray non-numeric value (e.g. a click event
        // forwarded by accident) reaching SpeechSynthesisUtterance.rate.
        const safeRate = (typeof rate === "number" && rate > 0) ? rate : 1;

        const speakId = speakIdRef.current + 1;
        speakIdRef.current = speakId;
        isPausedRef.current = false;
        clearKeepAlive();
        window.speechSynthesis.cancel();

        let index = 0;
        const speakNext = () => {
            if (speakId !== speakIdRef.current) return; //a newer speech request took over
            if (index >= chunks.length) {
                clearKeepAlive();
                finish(); //callback runs the moment the last chunk ends
                return;
            }

            const currentChunk = chunks[index];
            const utterance = new SpeechSynthesisUtterance(currentChunk);
            index += 1;
            applyFemaleVoice(utterance); // also sets utterance.pitch
            utterance.rate = safeRate;
            utterance.volume = 1;
            let advanced = false;
            const proceed = () => {
                if (advanced || speakId !== speakIdRef.current) return;
                advanced = true;
                clearTimeout(watchdogId);
                speakNext();
            };
            const wordCount = currentChunk.split(/\s+/).filter(Boolean).length;
            const estimatedMs = (wordCount / (1.9 * safeRate)) * 1000 + 2000;
            const watchdogId = setTimeout(proceed, estimatedMs);

            utterance.onend = proceed;
            utterance.onerror = proceed;
            utteranceRef.current = utterance;
            window.speechSynthesis.speak(utterance);
        };

        // keeps the engine awake without touching a manual pause
        keepAliveRef.current = setInterval(() => {
            if (isPausedRef.current) return;
            if (window.speechSynthesis.speaking) {
                window.speechSynthesis.resume();
            }
        }, 8000);

        // cancel() needs a tick to settle, otherwise Chrome silently drops the next speak()
        setTimeout(speakNext, 60);
    };
    const handleStart = (rate = readingRateRef.current, textOverride) => {
      const textToSpeak = cleanTextForSpeech(textOverride ?? explanation) || cleanTextForSpeech(title) || "Welcome to IntelliLearn.";
      setReadCompletionMessage("");
      setSpeechStatus("Started");
      speakWithCallback(textToSpeak, () => {
        setSpeechStatus("Stopped");
        if (!textToSpeak.trim()) return;

        const followUpPrompt = "The entire content has been read. Say replay to hear it again, or say yes to ask a question.";
        setReadCompletionMessage("The entire content has been read.");
        setVoiceStep("followup");
        lastPromptRef.current = followUpPrompt;
        //mic opens exactly when the prompt finishes, not on a fixed timer
        speakWithCallback(followUpPrompt, () => {
          startListening();
        });
      }, rate);
    };

    //Question handling
    const handleQuestion = async (questionText) => {
        const question = (questionText || "").trim();

        if (!question) {
            speak("Please ask your question.");
            return;
        }

        try {
            const response = await axios.post(`${API_BASE_URL}/api/qa`, {
                topic: title,
                question,
                content: explanation,
            });

            const answer = response.data.answer || "I could not answer that right now.";
            speakWithCallback(answer, () => {
                speakWithCallback("Do you have any other questions? Say yes or no.", () => {
                    startListening();
                });
            });
        } catch (error) {
            console.error(error);
            speak("Sorry, I could not answer that question right now.");
        }
    };
    //pause button
    const handlePause = () => {
        setSpeechStatus("Paused");
        isPausedRef.current = true;
        window.speechSynthesis.pause();
    };

    //Resume button
    const handleResume = () => {
        setSpeechStatus("Resumed");
        isPausedRef.current = false;
        window.speechSynthesis.resume();
    };
    //stop button
    const handleStop = () => {
        setSpeechStatus("Stopped");
        speakIdRef.current += 1; //drops any pending chunks of the current queue
        isPausedRef.current = false;
        clearKeepAlive();
        window.speechSynthesis.cancel();
        stopListening();
    };

    const speechStatusRef = useRef("Stopped");
    useEffect(() => {
        speechStatusRef.current = speechStatus;
    }, [speechStatus]);
    const voiceStepRef = useRef(voiceStep);
    useEffect(() => {
        voiceStepRef.current = voiceStep;
    }, [voiceStep]);
    useEffect(() => {
        const handleAnyKeyDown = (event) => {
            if (event.ctrlKey || event.altKey || event.metaKey) return;

            const target = event.target;
            const isTypingTarget = target && (
                target.tagName === "INPUT" ||
                target.tagName === "TEXTAREA" ||
                target.isContentEditable
            );
            if (isTypingTarget) return;

            const status = speechStatusRef.current;
            if (status === "Started" || status === "Resumed") {
                handlePause();
            } else if (status === "Paused") {
                handleResume();
            }
        };

        window.addEventListener("keydown", handleAnyKeyDown);
        return () => window.removeEventListener("keydown", handleAnyKeyDown);
    }, []);

    //Sidemenu-Logout
    const handleLogout = async () => {
        try{
            speak("You have been logged out successfully.");
            setTimeout(async () => {
                await signOut(auth);
                navigate("/login");
            }, 5000);
        }
        catch(error){
            console.error("Error logging out:", error);
            // toast.error("Unable to log out. Please try again.");
        }
    };
    //side menu - profile details
    useEffect(() => {
    const fetchUser = async () => {
        const currentUser = auth.currentUser;
        setUser(currentUser);

        if (currentUser) {
            const docRef = doc(db, "Users", currentUser.uid);
            const docSnap = await getDoc(docRef);
            if (docSnap.exists()) {
                setUserName(docSnap.data().name || "Guest");
            } else {
                setUserName("Guest");
            }
            await loadHistory(currentUser.uid);
        } else {
            setUserName("");
            setHistory([]);
        }
    };
    fetchUser();
    }, []);

    const stopListening = () => {
        if (listeningTimeoutRef.current) {
            clearTimeout(listeningTimeoutRef.current);
            listeningTimeoutRef.current = null;
        }
        if (listenRetryRef.current) {
            clearTimeout(listenRetryRef.current);
            listenRetryRef.current = null;
        }
        if (rec && typeof rec.stop === "function") {
            try {
                rec.stop();
            } catch (error) {
                console.warn("Speech recognition could not stop:", error);
            }
        }
    };

    const startListening = (attempt = 0) => {
        if (!rec || typeof rec.start !== "function") return;

        if (listenRetryRef.current) {
            clearTimeout(listenRetryRef.current);
            listenRetryRef.current = null;
        }
        if (listeningTimeoutRef.current) {
            clearTimeout(listeningTimeoutRef.current);
            listeningTimeoutRef.current = null;
        }

        const retry = (delay) => {
            if (attempt >= 20) {
                console.warn("Speech recognition could not be started.");
                return;
            }
            listenRetryRef.current = setTimeout(() => startListening(attempt + 1), delay);
        };

        // the mic must not open while the browser is still speaking, otherwise it
        // either records our own voice or fails to open at all
        if (typeof window !== "undefined" && window.speechSynthesis &&
            (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
            retry(150);
            return;
        }

        // a recognition session that is still closing rejects start() with InvalidStateError
        if (isListeningRef.current) {
            try {
                rec.stop();
            } catch (error) {
                console.warn("Speech recognition could not stop before restart:", error);
            }
            retry(250);
            return;
        }

        try {
            rec.start();
            isListeningRef.current = true;
            // Only "menu"/"title" have their own spoken retry watchdog
            // (see the dedicated useEffect below); every other step had NO
            // recovery at all if the browser's speech recognizer silently
            // closed the mic without a result (a real, observed failure
            // mode - e.g. at the "shall we start learning?" confirm step).
            // This gives every step the same safety net: if nothing was
            // heard and the step hasn't moved on for some other reason
            // (a button click, etc.), quietly reopen the mic instead of
            // leaving the learner stuck talking to a dead microphone.
            const stepAtStart = voiceStepRef.current;
            listeningTimeoutRef.current = setTimeout(() => {
                listeningTimeoutRef.current = null;
                try {
                    rec.stop();
                } catch (error) {
                    console.warn("Speech recognition could not stop after timeout:", error);
                }
                if (voiceStepRef.current === stepAtStart) {
                    startListening();
                }
            }, 7000);
        } catch (error) {
            console.warn("Speech recognition could not start:", error);
            isListeningRef.current = false;
            try {
                rec.abort();
            } catch (abortError) {
                console.warn("Speech recognition could not abort:", abortError);
            }
            retry(300);
        }
    };

    const speakPromptAndListen = (prompt) => {
        speakWithCallback(prompt, () => {
            if (!title.trim()) {
                startListening();
            }
        });
    };

    //keeps track of whether the mic is really open, so start/stop never collide
    useEffect(() => {
        if (!rec) return;

        rec.onstart = () => {
            isListeningRef.current = true;
            setIsListening(true);
        };
        rec.onend = () => {
            isListeningRef.current = false;
            setIsListening(false);
        };
        rec.onerror = (event) => {
            isListeningRef.current = false;
            setIsListening(false);
            const errorType = event?.error;

            if (errorType === "no-speech") {
                // Logged (not warned) so it's easy to tell apart in the
                // console from a genuine error, while still being visible
                // when diagnosing "it didn't hear me" reports.
                console.log("Speech recognition: no speech detected.");
            } else if (errorType && errorType !== "aborted") {
                console.warn("Speech recognition error:", errorType);
            }

            // A recoverable error (overwhelmingly "no-speech", which fires
            // easily for a short utterance like "source two") used to leave
            // the mic silently closed for up to 7 seconds, until the
            // generic silence watchdog in startListening() happened to
            // notice - with no cue in between that anything was still
            // listening. That silent gap is exactly what reads as "the mic
            // isn't working," most noticeably in the quick back-and-forth
            // of the source-selection step. Reopening right away instead of
            // waiting on that watchdog closes the gap. Permission/hardware
            // failures are excluded, since retrying those immediately would
            // just spin without ever succeeding.
            const recoverable = errorType && !["aborted", "not-allowed", "audio-capture", "service-not-allowed"].includes(errorType);
            if (recoverable) {
                startListening();
            }
        };

        return () => {
            rec.onstart = null;
            rec.onend = null;
            rec.onerror = null;
        };
    }, []);

    useEffect(() => {
        return () => {
            clearKeepAlive();
            if (listenRetryRef.current) clearTimeout(listenRetryRef.current);
            if (listeningTimeoutRef.current) clearTimeout(listeningTimeoutRef.current);
        };
    }, []);
    //side menu - history
    const saveHistory = async (topic, explanation) => {
    if (!auth.currentUser) 
        return;
    try {
        await addDoc(collection(db, "history"), {
            userId: auth.currentUser.uid,
            title: topic,
            explanation: explanation,
            createdAt: serverTimestamp(),
        });
    } catch (error) {
        console.error("Unable to save history:", error);
    }
};
    const loadHistory = async (uid) => {
    if (!uid) {
        setHistory([]);
        return;
    }
    setLoadingHistory(true);
    try {
        const q = query(
            collection(db, "history"),
            where("userId", "==", uid)
        );
        const querySnapshot = await getDocs(q);
        const historyList = querySnapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
        }));

        historyList.sort((a, b) => {
            const aTime = a.createdAt?.seconds || 0;
            const bTime = b.createdAt?.seconds || 0;
            return bTime - aTime;
        });

        setHistory(historyList);
    } catch (error) {
        console.error("Unable to load history:", error);
        setHistory([]);
    } finally {
        setLoadingHistory(false);
    }
};
    const handleHistoryClick = async (event) => {
        event.preventDefault();
        setActiveView("history");
        if (auth.currentUser) {
            await loadHistory(auth.currentUser.uid);
        }
    };
    const handleHomeClick = (event) => {
        event.preventDefault();
        setActiveView("home");
    };
    const handleHistorySelect = (id) => {
        setSelectedHistoryId(id);
        setActiveView("history");
    };
    const handleProfileClick = (event) => {
        event.preventDefault();
        setActiveView("profile");
    };

    // Shared by the voice branch and the menu buttons (1/2/3).
    const chooseMenuOption = async (option) => {
        setRetryCount(0);
        hasGreetedRef.current = true;

        if (option === 1) {
            // Transition only; the entry-step watchdog effect (below) owns
            // prompting for "title" so this doesn't race it with a second,
            // overlapping speakWithCallback call.
            setActiveView("home");
            setVoiceStep("title");
        } else if (option === 2) {
            setActiveView("history");
            if (auth.currentUser) {
                await loadHistory(auth.currentUser.uid);
            }
            setHistoryTopicInput("");
            setVoiceStep("historyTopic");
            speakWithCallback("Search history opened. Please tell me the title or topic you learned previously.", () => {
                startListening();
            });
        } else if (option === 3) {
            setActiveView("profile");
            setVoiceStep("profile");
            const info = `Your name is ${userName || "Guest"}. Your email is ${user?.email || "not available"}. Say back to return to the main menu.`;
            speakWithCallback(info, () => {
                startListening();
            });
        }
    };

    // Shared by the voice branch and the "Go" button on the history-topic prompt.
    // Intelligently matches natural spoken phrases ("I want to learn Machine
    // Learning again") against stored titles ("Introduction to Machine
    // Learning") via keyword overlap rather than exact/substring matching.
    const handleHistoryTopicSpoken = (spokenTopic) => {
        const spoken = (spokenTopic || "").trim();
        if (!spoken) return;

        const result = matchHistoryTopic(history, spoken);

        if (result.status === "match") {
            const match = result.item;
            setTitle(match.title);
            setExplanation(match.explanation || "");
            setSelectedHistoryId(match.id);
            setHistoryTopicInput("");
            setActiveView("home");
            // History never stored sources, so this path never announces
            // or displays them - not an error, just not applicable.
            setSources([]);
            sourcesRef.current = [];
            sourcesFetchedRef.current = false;
            setSelectedSources([]);
            selectedSourcesRef.current = [];
            searchIdRef.current = null;
            toast.success(`Loaded "${match.title}" from your history.`);
            setVoiceStep("speedSelect");
            speakWithCallback(`Opening your previous lesson on ${match.title}. At what speed would you like me to explain this topic? Say slow, normal, or fast.`, () => {
                startListening();
            });
        } else if (result.status === "ambiguous") {
            setHistoryTopicInput("");
            speakWithCallback(`I found ${result.items.length} lessons related to ${result.queryLabel}. Please say the full topic you want to open.`, () => {
                startListening();
            });
        } else {
            setHistoryTopicInput("");
            speakWithCallback("I couldn't find that topic in your learning history. Please try saying the topic again.", () => {
                startListening();
            });
        }
    };

    // Global commands layered on top of the per-step voice logic, available
    // anywhere within the Search History flow or an opened-from-history
    // lesson: "go back" returns to the search prompt, "close history" /
    // "go to home" leaves the section entirely. Returns true if it handled
    // the transcript, so the caller skips the normal per-step handling.
    const HISTORY_CONTEXT_STEPS = new Set([
        "historyTopic", "speedSelect", "confirm", "followup", "qaFollowup", "questions",
    ]);
    const handleGlobalHistoryCommand = (currentStep, spokenText) => {
        if (!HISTORY_CONTEXT_STEPS.has(currentStep)) return false;

        if (currentStep !== "historyTopic" && /\bgo\s*back\b/i.test(spokenText)) {
            setVoiceStep("historyTopic");
            speakWithCallback("Returning to Search History. Please tell me the title or topic you learned previously.", () => {
                startListening();
            });
            return true;
        }

        if (/\bclose\s*history\b/i.test(spokenText) || /\bgo\s*(to\s*)?home\b/i.test(spokenText)) {
            // Transition only; the entry-step watchdog effect owns prompting
            // for "menu" so this doesn't race it with a second speak call.
            setActiveView("home");
            setRetryCount(0);
            setVoiceStep("menu");
            return true;
        }

        return false;
    };

    // Shared by the voice branch and the "Back to Menu" button on the profile view.
    const handleProfileBack = () => {
        setActiveView("home");
        setRetryCount(0);
        setVoiceStep("menu");
    };

    //topic search
    const SPEED_QUESTION = "What reading speed would you like? Slow, normal, or fast.";

    const describeSource = (source) => source.domain;

    // Builds the spoken source announcement. `fetched` distinguishes a live
    // Tavily-backed generation (may legitimately have zero sources) from a
    // topic loaded from history (never had sources) - only the former ever
    // mentions sources at all.
    const buildSourceAnnouncement = (sourcesList, fetched) => {
        if (!fetched) return "";
        if (!sourcesList.length) {
            return "No reliable sources were available for this topic. ";
        }
        const count = sourcesList.length;
        const countPhrase = count === 1 ? "one source" : `${count} sources`;
        const intro = `Before we begin, this learning content was prepared using information extracted from ${countPhrase}. `;
        const sourceLines = sourcesList.map((s, i) => `Source ${i + 1}: ${describeSource(s)}. `).join("");
        const closing = "These are the main sources used to prepare your learning content. ";
        return intro + sourceLines + closing;
    };

    // Speaks `leadingText` (which can be long - the full multi-source
    // announcement) and only once it has FULLY finished, speaks the
    // reading-speed question as its own fresh utterance before listening.
    // Chaining a long, many-sentence announcement directly into the same
    // utterance queue as the follow-up question was the likely cause of
    // the mic failing to catch input right after sources were read aloud -
    // a short reset gap gives the speech engine a clean boundary instead
    // of one long unbroken chain of chunks.
    const speakThenAskSpeed = (leadingText) => {
        const askSpeed = () => {
            speakWithCallback(SPEED_QUESTION, () => {
                startListening();
            });
        };

        if (leadingText && leadingText.trim()) {
            speakWithCallback(leadingText, () => {
                setTimeout(askSpeed, 400);
            });
        } else {
            askSpeed();
        }
    };

    // Phase 1: runs the Tavily search and shows the Source Preview / Trust
    // Indicator - no explanation is generated yet. The learner picks which
    // sources to keep (voiceStep "sourceSelect"), then a reading speed, then
    // confirms "yes" to actually generate the content (see generateExplanation
    // below), which is what makes the backend's /api/sources + /api/explain
    // split worthwhile: one Tavily call, reused however the pick turns out.
    const fetchSources = async (topicText = title) => {
        const topic = (topicText || "").trim();
        if (!topic) {
            toast.error("Please enter a title first.");
            return;
        }

        try {
            const response = await axios.post(`${API_BASE_URL}/api/sources`, { topic });
            const fetchedSources = response.data.sources || [];
            searchIdRef.current = response.data.searchId || null;

            setSources(fetchedSources);
            sourcesRef.current = fetchedSources;
            sourcesFetchedRef.current = true;
            // Nothing is pre-selected - the learner picks which sources to
            // use before continuing, rather than starting from "everything".
            setSelectedSources([]);
            selectedSourcesRef.current = [];

            const announcement = buildSourceAnnouncement(fetchedSources, true);
            if (fetchedSources.length) {
                setVoiceStep("sourceSelect");
                speakWithCallback(announcement, () => {
                    setTimeout(() => {
                        speakWithCallback(SOURCE_SELECTION_PROMPT, () => startListening());
                    }, 400);
                });
            } else {
                setVoiceStep("speedSelect");
                speakThenAskSpeed(announcement);
            }
        } catch (error) {
            console.error(error);
            const message = error?.response?.data?.message || "Unable to fetch sources right now. Please make sure the backend server is running.";
            toast.error(message);
        }
    };

    // Phase 2: generates the explanation from just the sources the learner
    // selected (searchIdRef ties this back to the same Tavily search fetchSources
    // already ran, so this never re-searches). Called once the learner has
    // picked sources, a reading speed, and confirmed "yes" at the "confirm" step.
    const generateExplanation = async (topicText = title) => {
        const topic = (topicText || "").trim();
        if (!topic) {
            toast.error("Please enter a title first.");
            throw new Error("Missing topic");
        }

        const selectedUrls = selectedSourcesRef.current
            .map((index) => sourcesRef.current[index]?.url)
            .filter(Boolean);

        try {
            const response = await axios.post(`${API_BASE_URL}/api/explain`, {
                topic,
                searchId: searchIdRef.current,
                selectedUrls,
            });
            const result = response.data.explanation || response.data.message || "";
            setExplanation(result);
            await saveHistory(topic, result);
            if (auth.currentUser) {
                await loadHistory(auth.currentUser.uid);
            }
            toast.success("Explanation generated successfully!");
            return result;
        } catch (error) {
            console.error(error);
            const message = error?.response?.data?.message || "Unable to process your title right now. Please make sure the backend server is running.";
            toast.error(message);
            throw error;
        }
    };

    const searchTitle = async () => {
        await fetchSources(title);
    };

    const updateReadingRate = (rate) => {
        readingRateRef.current = rate;
    };

    // Shared by the voice branch and the speed buttons, so both paths behave identically.
    const selectReadingSpeed = (rate) => {
        updateReadingRate(rate);
        setVoiceStep("confirm");
        const rateLabel = rate === 0.7 ? "slow" : rate === 1.3 ? "fast" : "normal";
        speakWithCallback(`Okay, ${rateLabel} speed selected. Shall I start explaining the content? Say yes or no.`, () => {
            startListening();
        });
    };

    // Voice commands for the source preview, checked while the app is
    // waiting for a reading-speed answer. Returns true if it handled the
    // transcript (and re-asked the speed question), so the caller skips
    // the normal slow/normal/fast check for this utterance. Does nothing
    // (returns false) when there are no sources to navigate, leaving the
    // existing speed-selection behavior completely unaffected.
    const handleSourceVoiceCommand = (transcript) => {
        const list = sourcesRef.current;
        if (!list.length) return false;

        if (/\b(repeat sources|tell me the sources|read source details)\b/i.test(transcript)) {
            const announcement = buildSourceAnnouncement(list, true);
            speakThenAskSpeed(announcement);
            return true;
        }

        const sourceMatch = transcript.match(/\bsource\s+(\d+)\b/i);
        if (sourceMatch) {
            const index = parseInt(sourceMatch[1], 10) - 1;
            const source = list[index];

            if (!source) {
                speakWithCallback(`I only have ${list.length} source${list.length === 1 ? "" : "s"}. Please say a number between 1 and ${list.length}.`, () => {
                    startListening();
                });
                return true;
            }

            const wantsOpen = /\bopen\b/i.test(transcript);
            if (wantsOpen && typeof window !== "undefined") {
                window.open(source.url, "_blank", "noopener,noreferrer");
            }

            speakThenAskSpeed(`Source ${index + 1} is ${source.domain}.`);
            return true;
        }

        if (/\bskip\b/i.test(transcript)) {
            speakThenAskSpeed("");
            return true;
        }

        return false;
    };

    // Multi-select source picking for the dedicated "sourceSelect" voice
    // step (inserted between generating the explanation and asking for a
    // reading speed). Shared between the spoken commands below and the
    // per-card toggle / Continue buttons in SourcePreviewGrid, so both
    // input paths stay in sync.
    const toggleSourceSelection = (index) => {
        const current = selectedSourcesRef.current;
        const next = current.includes(index)
            ? current.filter((i) => i !== index)
            : [...current, index].sort((a, b) => a - b);
        selectedSourcesRef.current = next;
        setSelectedSources(next);
    };

    const selectAllSources = () => {
        const all = sourcesRef.current.map((_, i) => i);
        selectedSourcesRef.current = all;
        setSelectedSources(all);
    };

    const clearSelectedSources = () => {
        selectedSourcesRef.current = [];
        setSelectedSources([]);
    };

    // Shared by the "Continue" button and the spoken "continue"/"done" commands.
    const proceedFromSourceSelection = () => {
        setVoiceStep("speedSelect");
        speakThenAskSpeed("");
    };

    const SOURCE_SELECTION_PROMPT = "No sources are selected yet. Please say the source number to select it for content generation, select all, or say continue once you have chosen.";

    // Speech recognizers usually transcribe a spoken digit as its word form
    // (or a homophone of it - "two" as "too"/"to", "four" as "for") rather
    // than the numeral, so matching only \d+ missed most real "source two"
    // utterances. This maps both forms to the same number.
    const SOURCE_NUMBER_WORDS = {
        one: 1, won: 1,
        two: 2, too: 2, to: 2,
        three: 3, free: 3,
        four: 4, for: 4, fore: 4,
        five: 5,
        six: 6,
        seven: 7,
        eight: 8, ate: 8,
        nine: 9,
        ten: 10,
    };
    const wordOrDigitToNumber = (token) => {
        if (!token) return null;
        const clean = token.toLowerCase();
        if (/^\d+$/.test(clean)) return parseInt(clean, 10);
        return SOURCE_NUMBER_WORDS[clean] ?? null;
    };

    // Finds which source number the learner named, in any of: "source 2",
    // "source number two", "select source 2", "deselect source two", or just
    // a bare "2" / "two" with no "source" prefix at all (the simplified
    // prompt only asks for the number). Returns a zero-based index, or null.
    const extractSourceIndex = (transcript) => {
        const withSourceMatch = transcript.match(/\bsource\s+(?:number\s+)?(\w+)\b/i);
        if (withSourceMatch) {
            const number = wordOrDigitToNumber(withSourceMatch[1]);
            if (number !== null) return number - 1;
        }

        // No "source" mention at all - only treat the WHOLE utterance as a
        // number (optionally with "select"/"deselect"/"number" around it),
        // so an unrelated "to"/"for" inside a longer sentence never gets
        // misread as a source pick.
        const words = transcript.toLowerCase().replace(/[^a-z0-9\s]/g, " ").trim().split(/\s+/).filter(Boolean);
        const meaningfulWords = words.filter((w) => !["select", "deselect", "remove", "number"].includes(w));
        if (meaningfulWords.length === 1) {
            const number = wordOrDigitToNumber(meaningfulWords[0]);
            if (number !== null) return number - 1;
        }

        return null;
    };

    // Voice commands for the source-selection step. Unlike
    // handleSourceVoiceCommand above (a handful of read-only commands
    // available while asking for a reading speed), this always resolves
    // the transcript one way or another, falling back to a re-prompt.
    const handleSourceSelectionSpeech = (transcript) => {
        if (/\b(continue|done|next|proceed|ready|that's (all|it))\b/i.test(transcript)) {
            proceedFromSourceSelection();
            return;
        }

        if (/\bselect\s+all\b/i.test(transcript)) {
            selectAllSources();
            speakWithCallback("All sources are selected. Say continue when you are ready.", () => startListening());
            return;
        }

        if (/\b(deselect|remove)\s+all\b|\bselect\s+none\b|\bclear\s+selection\b/i.test(transcript)) {
            clearSelectedSources();
            speakWithCallback("All sources have been deselected. Say continue to proceed, or select a source by number.", () => startListening());
            return;
        }

        if (/\brepeat\s+sources\b/i.test(transcript)) {
            const announcement = buildSourceAnnouncement(sourcesRef.current, true);
            speakWithCallback(announcement, () => {
                setTimeout(() => {
                    speakWithCallback(SOURCE_SELECTION_PROMPT, () => startListening());
                }, 400);
            });
            return;
        }

        const index = extractSourceIndex(transcript);
        if (index === null) {
            speakWithCallback("Please say the source number to select or deselect it, select all, or continue.", () => startListening());
            return;
        }

        const source = sourcesRef.current[index];
        if (!source) {
            speakWithCallback(`I only have ${sourcesRef.current.length} sources. Please say a valid source number.`, () => startListening());
            return;
        }

        const wantsDeselect = /\b(deselect|remove)\b/i.test(transcript);
        const wasSelected = selectedSourcesRef.current.includes(index);

        // An explicit "deselect"/"remove" always removes it; an explicit
        // "select" always adds it; a bare "source 2" (or just "2") toggles
        // whatever state it's currently in.
        if (wantsDeselect) {
            if (wasSelected) toggleSourceSelection(index);
            speakWithCallback(`Source ${index + 1}, ${source.domain}, has been deselected.`, () => startListening());
        } else if (/\bselect\b/i.test(transcript)) {
            if (!wasSelected) toggleSourceSelection(index);
            speakWithCallback(`Source ${index + 1}, ${source.domain}, is selected.`, () => startListening());
        } else {
            toggleSourceSelection(index);
            speakWithCallback(`Source ${index + 1}, ${source.domain}, ${wasSelected ? "has been deselected" : "is selected"}.`, () => startListening());
        }
    };

    // Shared by the voice branch and the Yes/No buttons for the "start explaining" prompt.
    const respondToStart = (wantsStart) => {
        if (wantsStart) {
            setVoiceStep("title");
            speakWithCallback("Generating your explanation now, please wait.", async () => {
                try {
                    const result = await generateExplanation(title);
                    handleStart(readingRateRef.current, result);
                } catch (error) {
                    // generateExplanation already surfaced a toast with the
                    // specific reason - just give the learner a way back in.
                    console.error(error);
                    setVoiceStep("confirm");
                    speakWithCallback("I couldn't generate the explanation. Say yes to try again, or no to wait.", () => {
                        startListening();
                    });
                }
            });
        } else {
            speak("Okay, we will wait.");
            setVoiceStep("title");
        }
    };

    const askQuizQuestion = (index, questions) => {
        const q = questions[index];
        if (!q) return;
        setQuizFeedback("");
        const text = `Question ${index + 1}. ${q.question} Option A: ${q.options.A}. Option B: ${q.options.B}. Option C: ${q.options.C}. Option D: ${q.options.D}. Please say the option letter.`;
        speakWithCallback(text, () => {
            startListening();
        });
    };

    const startQuiz = async () => {
        try {
            toast.info("Preparing your quiz...");
            const response = await axios.post(`${API_BASE_URL}/api/quiz/generate`, {
                topic: title,
                content: explanation,
            });

            if (!response.data.success || !Array.isArray(response.data.questions)) {
                throw new Error(response.data.message || "Quiz generation failed");
            }

            const questions = response.data.questions;
            quizQuestionsRef.current = questions;
            setQuizQuestions(questions);
            quizIndexRef.current = 0;
            setQuizIndex(0);
            quizCorrectCountRef.current = 0;
            setQuizCorrectCount(0);
            setQuizFeedback("");
            setVoiceStep("quiz");
            askQuizQuestion(0, questions);
        } catch (error) {
            console.error(error);
            toast.error("I couldn't create the quiz right now. Would you like to try again?");
            speakWithCallback("I couldn't create the quiz right now. Would you like to try again? Say yes or no.", () => {
                startListening();
            });
        }
    };

    // Shared by the voice branch and the Yes/No buttons for the quiz prompt.
    const respondToQuiz = (wantsQuiz) => {
        if (wantsQuiz) {
            startQuiz();
        } else {
            setVoiceStep("title");
            speakWithCallback("Thank you for learning with IntelliLearn.", () => {
                resetSession();
            });
        }
    };

    const finishQuiz = () => {
        const correct = quizCorrectCountRef.current;
        const total = quizQuestionsRef.current.length;
        const message = scoreMessage(correct, total);
        setQuizScoreMessage(message);
        setVoiceStep("quizResult");
        speakWithCallback(message, () => {
            setTimeout(() => resetSession(), 1500);
        });
    };

    // Shared by the voice branch (normalized transcript) and the on-screen option buttons.
    const handleQuizAnswer = (letter) => {
        if (quizFeedback) return; // already answered, waiting to advance

        const questions = quizQuestionsRef.current;
        const index = quizIndexRef.current;
        const q = questions[index];
        if (!q) return;

        const isCorrect = letter === q.correctAnswer;
        const feedbackText = isCorrect
            ? randomCorrectPhrase()
            : incorrectPhrase(q.correctAnswer, q.options[q.correctAnswer], q.explanation);

        setQuizFeedback(feedbackText);
        if (isCorrect) {
            quizCorrectCountRef.current += 1;
            setQuizCorrectCount(quizCorrectCountRef.current);
        }

        speakWithCallback(feedbackText, () => {
            const nextIndex = index + 1;
            if (nextIndex >= questions.length) {
                finishQuiz();
            } else {
                quizIndexRef.current = nextIndex;
                setQuizIndex(nextIndex);
                askQuizQuestion(nextIndex, questions);
            }
        });
    };

    // Clears the completed session so the app is ready for the next topic.
    const resetSession = () => {
        setTitle("");
        setExplanation("");
        setReadCompletionMessage("");
        setShowQuestionBox(false);
        updateQuestionInput("");
        setQuizQuestions([]);
        quizQuestionsRef.current = [];
        setQuizIndex(0);
        quizIndexRef.current = 0;
        setQuizCorrectCount(0);
        quizCorrectCountRef.current = 0;
        setQuizFeedback("");
        setQuizScoreMessage("");
        setSources([]);
        sourcesRef.current = [];
        sourcesFetchedRef.current = false;
        setSelectedSources([]);
        selectedSourcesRef.current = [];
        searchIdRef.current = null;
        setSelectedHistoryId(null);
        setHistoryTopicInput("");
        setActiveView("home");
        setRetryCount(0);
        setVoiceStep("menu");
    };

    const updateQuestionInput = (value) => {
        questionInputRef.current = value;
        setQuestionInput(value);
    };

    const startQuestionPrompt = (promptText) => {
        setShowQuestionBox(true);
        updateQuestionInput("");
        setVoiceStep("questions");
        speakWithCallback(promptText, () => {
            startListening();
        });
    };

    const handleQuestionSubmit = async () => {
        const question = questionInputRef.current.trim();

        if (!question) {
            toast.error("Please enter a question first.");
            speak("Please type or say your question.");
            return;
        }

        try {
            const response = await axios.post(`${API_BASE_URL}/api/qa`, {
                topic: title,
                question,
                content: explanation,
            });

            const answer = response.data.answer || "I could not answer that right now.";
            updateQuestionInput("");
            setVoiceStep("qaFollowup");
            toast.success("Question received.");
            speakWithCallback(answer, () => {
                setVoiceStep("qaFollowup");
                speakWithCallback("Do you have any other questions? Say yes or no.", () => {
                    startListening();
                });
            });
        } catch (error) {
            console.error(error);
            const message = error?.response?.data?.message || "Unable to answer your question right now. Please make sure the backend server is running.";
            toast.error(message);
            speak("Sorry, I could not answer that question right now.");
        }
    };

    // Watchdog for the two entry steps that wait on spoken input with no
    // onresult-driven retry loop of their own: the initial 1/2/3 menu, and
    // title capture once the user has picked option 1. Re-prompts (up to 3
    // times) if speech recognition never delivers a result at all.
    useEffect(() => {
        if (voiceStep !== "menu" && voiceStep !== "title") return;
        if (voiceStep === "title" && title.trim()) return;

        if (retryCount >= 3) {
            speak(voiceStep === "menu"
                ? "No selection received. Please use the menu buttons below."
                : "No title received. Please type your title.");
            return;
        }

        let prompt;
        if (voiceStep === "menu") {
            if (retryCount === 0) {
                prompt = hasGreetedRef.current
                    ? "Welcome to IntelliLearn, Your ultimate Learning Companion. Say learn new content, history, or profile."
                    : "Welcome to IntelliLearn, your ultimate learning companion. Say learn new content, history, or profile. You can also say 1, 2, or 3.";
                hasGreetedRef.current = true;
            } else {
                prompt = "I didn't hear your choice. Please say learn new content, history, or profile.";
            }
        } else {
            prompt = retryCount === 0
                ? "Please say your title."
                : "I didn't hear your title. Please say your title again.";
        }

        lastPromptRef.current = prompt;

        if (rec && typeof rec.stop === "function") {
            try {
                rec.stop();
            } catch (error) {
                console.warn("Speech recognition could not stop before prompt:", error);
            }
        }

        speakPromptAndListen(prompt);

        // The retry delay must cover how long the prompt itself takes to
        // speak PLUS a genuine listening window afterward. A flat delay was
        // shorter than longer prompts (like this menu's) take just to say,
        // so the retry fired mid-sentence, cancelled the prompt via
        // speechSynthesis.cancel(), and closed the mic before the user ever
        // got a real chance to answer.
        const wordCount = prompt.split(/\s+/).filter(Boolean).length;
        const estimatedSpeakMs = (wordCount / 2.2) * 1000 + 1500;
        const listenWindowMs = 7000;
        const retryTimer = setTimeout(() => {
            if (voiceStep === "title" && title.trim()) return;
            if (retryCount < 2) {
                setRetryCount((prev) => prev + 1);
            } else {
                setRetryCount(3);
            }
        }, estimatedSpeakMs + listenWindowMs);

        return () => {
            clearTimeout(retryTimer);
        };
    }, [retryCount, title, voiceStep]);

    useEffect(() => {
        if (!rec) return;
        rec.onresult = async (event) => {
            if (listeningTimeoutRef.current) {
                clearTimeout(listeningTimeoutRef.current);
                listeningTimeoutRef.current = null;
            }

            const transcript = event.results[0][0].transcript.trim();
            const normalizedTranscript = transcript.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
            const normalizedPrompt = lastPromptRef.current.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

            if (transcript && handleGlobalHistoryCommand(voiceStep, transcript)) {
                return;
            }

            if (voiceStep === "menu") {
                if (!transcript) return;
                // Bare single-digit utterances ("1") are acoustically identical
                // to their word form ("one") but browser speech recognizers
                // sometimes transcribe them as homophones instead ("won" for
                // one, "to"/"too" for two) - accept those too.
                const wantsNew = /\b(1|one|won)\b/i.test(transcript) || /\b(new|learn)\b/i.test(transcript);
                const wantsHistory = /\b(2|two|too|to)\b/i.test(transcript) || /\bhistory\b/i.test(transcript);
                const wantsProfile = /\b(3|three|free)\b/i.test(transcript) || /\bprofile\b/i.test(transcript);

                if (wantsNew) {
                    chooseMenuOption(1);
                } else if (wantsHistory) {
                    chooseMenuOption(2);
                } else if (wantsProfile) {
                    chooseMenuOption(3);
                } else {
                    console.warn('Menu step: unrecognized transcript ->', JSON.stringify(transcript));
                    speakWithCallback("Please say learn new content, history, or profile.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "historyTopic") {
                if (!transcript) return;
                handleHistoryTopicSpoken(transcript);
            }
            else if (voiceStep === "profile") {
                if (!transcript) return;
                const wantsBack = /\b(back|menu|home|return)\b/i.test(transcript);

                if (wantsBack) {
                    handleProfileBack();
                } else {
                    speakWithCallback("Say back to return to the main menu.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "title") {
                if (!transcript) return;
                if (
                    normalizedTranscript === normalizedPrompt ||
                    normalizedTranscript.includes("didnt hear your title") ||
                    normalizedTranscript.includes("please say your title")
                ) {
                    return;
                }
                setTitle(transcript);
                toast.success(`Title set to: ${transcript}`);
                setVoiceStep("explain");
                speakWithCallback("Please say explain for explaining the content", () => {
                    startListening();
                });
            }
            else if (voiceStep === "explain") {
                const wantsExplanation = /\b(explain|explanation)\b/i.test(transcript);

                if (wantsExplanation) {
                    await fetchSources(title);
                } else {
                    speakWithCallback("Please say explain to get the content.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "sourceSelect") {
                if (!transcript) return;
                handleSourceSelectionSpeech(transcript);
            }
            else if (voiceStep === "speedSelect") {
                if (!transcript) return;
                if (handleSourceVoiceCommand(transcript)) return;

                let rate = null;
                if (/\bslow\b/i.test(transcript)) rate = 0.7;
                else if (/\b(fast|quick|quickly)\b/i.test(transcript)) rate = 1.3;
                else if (/\b(normal|medium|regular|standard)\b/i.test(transcript)) rate = 1.0;

                if (rate !== null) {
                    selectReadingSpeed(rate);
                } else {
                    speakWithCallback("Please say slow, normal, or fast.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "confirm") {
                const wantsYes = /\b(yes|yeah|yep|yup|start|okay|ok|sure|please|correct|ready|go ahead)\b/i.test(transcript);
                const wantsNo = /\b(no|nope|not now|wait|cancel|hold on|later)\b/i.test(transcript);

                if (wantsYes) {
                    respondToStart(true);
                } else if (wantsNo) {
                    respondToStart(false);
                } else {
                    speakWithCallback("Please say yes to start explaining, or no to wait.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "followup") {
                const wantsReplay = /\b(replay|again|repeat|read again)\b/i.test(transcript);
                const wantsQuestion = /\b(yes|question|ask|go|search)\b/i.test(transcript);

                if (wantsReplay) {
                    setVoiceStep("title");
                    speakWithCallback("Sure, I will read it again.", () => {
                        handleStart(readingRateRef.current);
                    });
                } else if (wantsQuestion) {
                    startQuestionPrompt("Please ask your question now.");
                } else {
                    speakWithCallback("Please say replay to hear it again or yes to ask a question.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "qaFollowup") {
                const wantsAnother = /\b(yes|another|again|continue|sure)\b/i.test(transcript);
                const wantsStop = /\b(no|stop|thanks|thank\s?you|done|finish(ed)?|end)\b/i.test(transcript)
                    || /that.?s\s+all/i.test(transcript);

                if (wantsAnother) {
                    startQuestionPrompt("Please ask your next question now.");
                } else if (wantsStop) {
                    setShowQuestionBox(false);
                    setVoiceStep("quizConfirm");
                    speakWithCallback("Would you like to play an interactive quiz about this topic? Say yes or no.", () => {
                        startListening();
                    });
                } else {
                    speakWithCallback("Please say yes for another question or no to finish.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "questions") {
                if (!transcript) return;

                if (/\b(search|go|submit|send)\b/i.test(transcript)) {
                    await handleQuestionSubmit();
                } else {
                    updateQuestionInput(transcript);
                    setShowQuestionBox(true);
                    speakWithCallback("Your question is ready. Say search to submit it.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "quizConfirm") {
                const wantsYes = /\b(yes|sure|okay|ok|start|quiz|play)\b/i.test(transcript);
                const wantsNo = /\b(no|not now|skip|later|finish|done)\b/i.test(transcript);

                if (wantsYes) {
                    respondToQuiz(true);
                } else if (wantsNo) {
                    respondToQuiz(false);
                } else {
                    speakWithCallback("Please say yes to play the quiz or no to finish.", () => {
                        startListening();
                    });
                }
            }
            else if (voiceStep === "quiz") {
                if (!transcript) return;
                const letter = normalizeAnswer(transcript);

                if (letter) {
                    handleQuizAnswer(letter);
                } else {
                    speakWithCallback("Please say the option letter, like A, B, C or D.", () => {
                        startListening();
                    });
                }
            }
        };

        return () => {
            rec.onresult = null;
        };
    }, [voiceStep,navigate]);

    // Drives the visible voice-status pill - purely presentational, derived
    // from state that already exists for other reasons.
    const voiceStatus = isListening
        ? { variant: "listening", label: "Listening…" }
        : speechStatus === "Started" || speechStatus === "Resumed"
        ? { variant: "speaking", label: "Speaking…" }
        : speechStatus === "Paused"
        ? { variant: "paused", label: "Paused" }
        : null;
    return (
        <div className="homecontainer">
            <div className="layout-shell">
                <aside className="sidebar">
                    <div className="sidebar-user">
                        <div className="user-avatar">👤</div>
                        <div className="user-name">{userName || "Guest"}</div>
                        <div className="user-email">{user?.email || ""}</div>
                    </div>

                    <div className="sidebar-theme-row">
                        <span>Dark mode</span>
                        <ThemeToggle />
                    </div>

                    <nav className="sidebar-nav">
                        <a className={`nav-item ${activeView === "home" ? "active" : ""}`} href="#home" onClick={handleHomeClick}>
                            <span className="nav-icon">🏠</span>
                            <span>Home</span>
                        </a>
                        <a className={`nav-item ${activeView === "history" ? "active" : ""}`} href="#history" onClick={handleHistoryClick}>
                            <span className="nav-icon">📜</span>
                            <span>History</span>
                        </a>
                        {activeView === "history" && history.length > 0 && (
                            <div className="history-sidebar-list">
                                {history.map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        className={`history-sidebar-item ${selectedHistoryId === item.id ? "active" : ""}`}
                                        onClick={() => handleHistorySelect(item.id)}
                                    >
                                        {item.title}
                                    </button>
                                ))}
                            </div>
                        )}
                        <a className={`nav-item ${activeView === "profile" ? "active" : ""}`} href="#profile" onClick={handleProfileClick}>
                            <span className="nav-icon">👤</span>
                            <span>Profile</span>
                        </a>
                        <a className="nav-item nav-item-logout" href="#logout" onClick={handleLogout}>
                            <span className="nav-icon">🚪</span>
                            <span>Logout</span>
                        </a>
                    </nav>
                </aside>

                {/* ---------- Main Content (80%) ---------- */}
                <main className="main-content">
                    <header className="page-head">
                        <span className="eyebrow">Learning Companion</span>
                        <h1 className="page-title">IntelliLearn</h1>
                        <p className="page-sub">Search any topic and get a simple explanation.</p>
                    </header>

                    {activeView === "history" ? (
                        <div className="card history-card">
                            <span className="card-tab card-tab-alt">History</span>
                            <div className="card-icon">📜</div>
                            <h2>Your Saved History</h2>

                            {voiceStep === "historyTopic" ? (
                                <div style={{ marginBottom: "1rem", width: "100%" }}>
                                    <p className="muted" style={{ marginBottom: "0.4rem" }}>
                                        Please tell me the title or topic you learned previously. Say it, or type it below.
                                    </p>
                                    <input
                                        type="text"
                                        value={historyTopicInput}
                                        onChange={(e) => setHistoryTopicInput(e.target.value)}
                                        placeholder="Type a topic from your history"
                                        aria-label="Topic to reopen from your learning history"
                                        style={{ width: "100%", padding: "0.55rem", borderRadius: "8px", border: "1px solid #d0d7de" }}
                                    />
                                    <button
                                        type="button"
                                        className="search-button"
                                        onClick={() => handleHistoryTopicSpoken(historyTopicInput)}
                                        style={{ marginTop: "0.5rem" }}
                                    >
                                        Go
                                    </button>
                                    <p className="muted" style={{ marginTop: "0.5rem", fontSize: "13px" }}>
                                        Say "close history" or "go to home" to leave this section.
                                    </p>
                                </div>
                            ) : null}

                            {loadingHistory ? (
                                <p className="muted">Loading history...</p>
                            ) : history.length > 0 ? (
                                <div className="history-detail-card">
                                    {selectedHistoryId ? (
                                        (() => {
                                            const selectedItem = history.find((item) => item.id === selectedHistoryId);
                                            return (
                                                <>
                                                    <h3>{selectedItem?.title || "Selected title"}</h3>
                                                    <p>{selectedItem?.explanation || "No explanation available."}</p>
                                                </>
                                            );
                                        })()
                                    ) : (
                                        <p className="muted">Select a title from the sidebar to view its content.</p>
                                    )}
                                </div>
                            ) : (
                                <p className="muted">No saved history yet.</p>
                            )}
                        </div>
                    ) : activeView === "profile" ? (
                        <div className="card history-card">
                            <span className="card-tab card-tab-alt">Profile</span>
                            <div className="card-icon">👤</div>
                            <h2>Your Profile</h2>
                            <div className="history-detail-card">
                                <p><strong>Name:</strong> {userName || "Guest"}</p>
                                <p><strong>Email:</strong> {user?.email || "Not available"}</p>
                            </div>
                            <button type="button" className="search-button" aria-label="Back to main menu" onClick={handleProfileBack} style={{ marginTop: "1rem" }}>
                                Back to Menu
                            </button>
                        </div>
                    ) : (
                        <div className="cards">
                            <div className="card title-card">
                                <span className="card-tab">Start</span>
                                <h2>Learn Anything</h2>

                                {voiceStatus ? (
                                    <div className={`voice-status-pill ${voiceStatus.variant}`} role="status" aria-live="polite">
                                        <span className="voice-status-dot" aria-hidden="true"></span>
                                        {voiceStatus.label}
                                    </div>
                                ) : null}

                                {voiceStep === "menu" ? (
                                    <div className="confirm-buttons" role="group" aria-label="Main menu">
                                        <p className="muted">
                                            What would you like to do?
                                        </p>
                                        <button type="button" className="search-button" aria-label="Learn a new topic" onClick={() => chooseMenuOption(1)}>
                                            Learn New Topic
                                        </button>
                                        <button type="button" className="search-button" aria-label="Access your history" onClick={() => chooseMenuOption(2)}>
                                            History
                                        </button>
                                        <button type="button" className="search-button" aria-label="Open your profile" onClick={() => chooseMenuOption(3)}>
                                            Profile
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        <p className="muted">Type or speak a topic to get a short explanation.</p>
                                        <input
                                            type="text"
                                            className="title-input"
                                            placeholder="Enter a topic"
                                            value={title}
                                            onChange={(e) => setTitle(e.target.value)}
                                        />
                                        <button className="search-button" onClick={searchTitle}>Explain</button>
                                        <div className="btn-container">
                                            <button className="mic-button" onClick={() => handleStart()} aria-label="Start">⏵</button>
                                            <button className="mic-button" onClick={handlePause} aria-label="Pause">⏸</button>
                                            <button className="mic-button" onClick={handleResume} aria-label="Resume">⏯</button>
                                            <button className="mic-button" onClick={handleStop} aria-label="Stop">■</button>
                                        </div>
                                    </>
                                )}
                            </div>

                            <div className="card output-card">
                                <span className="card-tab card-tab-alt">Result</span>
                                <h2>Summary</h2>
                                {title ? (<p className="muted"><strong>Topic:</strong> {title}</p>) : (
                                    <p className="muted">Enter a topic to begin.</p>
                                )}
                                <div className="output-scroll">
                                <SourcePreviewGrid
                                    sources={voiceStep === "sourceSelect" ? sources : sources.filter((_, i) => selectedSources.includes(i))}
                                    selectable={voiceStep === "sourceSelect"}
                                    selectedIndices={selectedSources}
                                    onToggle={toggleSourceSelection}
                                    onContinue={proceedFromSourceSelection}
                                />
                                <div className="output-grid">
                                    {voiceStep === "speedSelect" ? (
                                        <div className="step-panel">
                                            <ReadingSpeedSelector onSelect={selectReadingSpeed} />
                                        </div>
                                    ) : null}

                                    {voiceStep === "confirm" ? (
                                        <div className="confirm-buttons" role="group" aria-label="Start explanation confirmation">
                                            <p className="muted">
                                                Shall I start explaining the content?
                                            </p>
                                            <button type="button" className="search-button" aria-label="Yes, start explaining" onClick={() => respondToStart(true)}>
                                                Yes
                                            </button>
                                            <button type="button" className="search-button" aria-label="No, wait" onClick={() => respondToStart(false)}>
                                                No
                                            </button>
                                        </div>
                                    ) : null}

                                    {explanation ? (<p className="output-text">{explanation}</p>) : (
                                        <p className="muted">Your explanation will appear here.</p>)}
                                    {readCompletionMessage ? (
                                        <p className="muted" style={{ marginTop: "0.5rem", color: "#2f855a" }}>
                                            {readCompletionMessage}
                                        </p>
                                    ) : null}
                                    {voiceStep === "followup" ? (
                                        <div className="confirm-buttons" role="group" aria-label="What would you like to do next">
                                            <button
                                                type="button"
                                                className="search-button"
                                                aria-label="Ask a question about this topic"
                                                onClick={() => startQuestionPrompt("Please ask your question now.")}
                                            >
                                                Ask a Question
                                            </button>
                                            <button
                                                type="button"
                                                className="search-button"
                                                aria-label="Take a quiz about this topic"
                                                onClick={() => startQuiz()}
                                            >
                                                Take Quiz
                                            </button>
                                        </div>
                                    ) : null}
                                    {showQuestionBox ? (
                                        <div className="step-panel">
                                            <p className="muted" style={{ marginBottom: "0.4rem" }}>
                                                Ask a question about this topic
                                            </p>
                                            <input
                                                type="text"
                                                value={questionInput}
                                                onChange={(e) => updateQuestionInput(e.target.value)}
                                                placeholder="Type your question here"
                                                style={{ width: "100%", padding: "0.55rem", borderRadius: "8px", border: "1px solid #d0d7de" }}
                                            />
                                            <button className="search-button" onClick={handleQuestionSubmit} style={{ marginTop: "0.5rem" }}>
                                                Go
                                            </button>
                                        </div>
                                    ) : null}

                                    {voiceStep === "quizConfirm" ? (
                                        <div className="confirm-buttons" role="group" aria-label="Quiz confirmation">
                                            <p className="muted">
                                                Would you like to play an interactive quiz about this topic?
                                            </p>
                                            <button type="button" className="search-button" aria-label="Yes, start quiz" onClick={() => respondToQuiz(true)}>
                                                Yes
                                            </button>
                                            <button type="button" className="search-button" aria-label="No, finish" onClick={() => respondToQuiz(false)}>
                                                No
                                            </button>
                                        </div>
                                    ) : null}

                                    {voiceStep === "quiz" && quizQuestions[quizIndex] ? (
                                        <div className="step-panel">
                                            <QuizSection
                                                question={quizQuestions[quizIndex]}
                                                questionNumber={quizIndex + 1}
                                                totalQuestions={quizQuestions.length}
                                                feedback={quizFeedback}
                                                disabled={Boolean(quizFeedback)}
                                                onAnswer={handleQuizAnswer}
                                            />
                                        </div>
                                    ) : null}

                                    {voiceStep === "quizResult" ? (
                                        <div className="step-panel">
                                            <QuizResult
                                                correct={quizCorrectCount}
                                                total={quizQuestions.length || 3}
                                                message={quizScoreMessage}
                                            />
                                        </div>
                                    ) : null}
                                </div>
                                </div>
                            </div>
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
}

export default Home;
