
import { GoogleGenAI, Type, Modality, GenerateContentResponse } from "@google/genai";

const getAI = () => new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

export const getSurvivalTips = async (query: string = "latest zombie survival tactics and horror news 2024") => {
  const ai = getAI();
  const response = await ai.models.generateContent({
    model: 'gemini-3-flash-preview',
    contents: query,
    config: {
      tools: [{ googleSearch: {} }],
    },
  });

  const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const links = groundingChunks
    .map((chunk: any) => ({
      title: chunk.web?.title || "Survival Resource",
      url: chunk.web?.uri || "#"
    }))
    .filter((link: any) => link.url !== "#");

  return {
    text: response.text,
    links
  };
};

export const analyzeTacticalImage = async (base64Image: string) => {
  const ai = getAI();
  const imagePart = {
    inlineData: {
      mimeType: 'image/jpeg',
      data: base64Image,
    },
  };
  const textPart = {
    text: "Analyze this image for tactical survival. If it's a room, suggest defensive spots. If it's an outdoor area, suggest escape routes. Be concise and gritty like a survival guide."
  };

  const response: GenerateContentResponse = await ai.models.generateContent({
    model: 'gemini-3-pro-preview',
    contents: { parts: [imagePart, textPart] },
  });

  return response.text;
};

/**
 * Native Browser Fallback for TTS
 */
const speakNativeFallback = (text: string) => {
  if (!window.speechSynthesis) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.9;
  utterance.pitch = 0.8;
  // Try to find a more robotic/serious voice if available
  const voices = window.speechSynthesis.getVoices();
  const googleVoice = voices.find(v => v.name.includes('Google UK English Male') || v.name.includes('Male'));
  if (googleVoice) utterance.voice = googleVoice;
  
  window.speechSynthesis.speak(utterance);
};

export const speakWarning = async (text: string) => {
  const ai = getAI();
  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text: `In a gritty, urgent military radio voice, say: ${text}` }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (base64Audio) {
      await playRawAudio(base64Audio);
    } else {
      // If no audio returned but no error, fallback
      speakNativeFallback(text);
    }
  } catch (err: any) {
    console.warn("Gemini TTS Unavailable (Quota likely exceeded). Falling back to native speech.", err.message);
    // Fallback to native browser speech synthesis so the game remains immersive
    speakNativeFallback(text);
  }
};

const playRawAudio = async (base64Data: string) => {
  const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
  const decode = (base64: string) => {
    const binaryString = atob(base64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
  };

  const decodeAudioData = async (data: Uint8Array, ctx: AudioContext, sampleRate: number, numChannels: number) => {
    const dataInt16 = new Int16Array(data.buffer);
    const frameCount = dataInt16.length / numChannels;
    const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);
    for (let channel = 0; channel < numChannels; channel++) {
      const channelData = buffer.getChannelData(channel);
      for (let i = 0; i < frameCount; i++) {
        channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
      }
    }
    return buffer;
  };

  const audioBuffer = await decodeAudioData(decode(base64Data), audioContext, 24000, 1);
  const source = audioContext.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(audioContext.destination);
  source.start();
};
