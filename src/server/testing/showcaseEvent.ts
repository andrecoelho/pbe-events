// The showcase event: what the landing page's hero shot shows (#81, screenshots/site.shots.ts). Laid out like a real
// event: 30 made-up questions on Daniel 1–6 in English and Spanish, mostly Points with a few True/False and Fill in
// the blank; opening slides, a break halfway with a "get ready" slide, and a closing slide; and the language colours a
// real event used (English blue, Spanish yellow). The live-run tests keep the demo's five questions (demoEvent.ts).
import type { DemoQuestion } from '@/server/testing/demoEvent';

export const SHOWCASE_COLORS = { en: '#406dce', es: '#fbf06f' } as const;

// Before question 1.
export const SHOWCASE_OPENING_SLIDES = [
  'PATHFINDER BIBLE EXPERIENCE\n\nDaniel 1–6\nFall Regional',
  '## Rules\n\n- Answer on your team’s device before the timer runs out\n- One answer per team\n- Judges’ decisions are final',
  '# Let the testing begin'
];

// The break comes before this question, then a "get ready" slide.
export const SHOWCASE_BREAK_BEFORE = 16;
export const SHOWCASE_BREAK_SLIDE = 'Break. We’ll be back soon.';
export const SHOWCASE_READY_SLIDE = 'Get ready to resume questions!';
export const SHOWCASE_CLOSING_SLIDE = 'You’ve done it! Thank you for taking part.';

export const SHOWCASE_QUESTIONS: DemoQuestion[] = [
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'In Daniel 1, which king of Babylon besieged Jerusalem?',
      answer: 'Nebuchadnezzar'
    },
    es: {
      prompt: 'En Daniel 1, ¿qué rey de Babilonia sitió Jerusalén?',
      answer: 'Nabucodonosor'
    }
  },
  {
    type: 'P',
    maxPoints: 4,
    seconds: 45,
    en: {
      prompt: 'Name the four young men from Judah chosen to serve in the king’s palace in Daniel 1.',
      answer: 'Daniel, Hananiah, Mishael, Azariah'
    },
    es: {
      prompt: 'Nombra a los cuatro jóvenes de Judá escogidos para servir en el palacio del rey en Daniel 1.',
      answer: 'Daniel, Ananías, Misael, Azarías'
    }
  },
  {
    type: 'FB',
    maxPoints: 1,
    seconds: 20,
    en: {
      prompt: 'The chief of the eunuchs gave Daniel the name ___.',
      answer: 'Belteshazzar'
    },
    es: {
      prompt: 'El jefe de los eunucos puso a Daniel el nombre de ___.',
      answer: 'Beltsasar'
    }
  },
  {
    type: 'TF',
    maxPoints: 1,
    seconds: 15,
    en: {
      prompt: 'Daniel asked to be given vegetables to eat and water to drink.',
      answer: 'true',
      clarification: 'Daniel 1:12'
    },
    es: {
      prompt: 'Daniel pidió que les dieran legumbres a comer y agua a beber.',
      answer: 'true',
      clarification: 'Daniel 1:12'
    }
  },
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'For how many days were Daniel and his friends tested?',
      answer: 'Ten days'
    },
    es: {
      prompt: '¿Por cuántos días fueron probados Daniel y sus compañeros?',
      answer: 'Diez días'
    }
  },
  {
    type: 'TF',
    maxPoints: 1,
    seconds: 15,
    en: {
      prompt: 'At the end of the test, Daniel and his friends looked thinner than the other young men.',
      answer: 'false',
      clarification: 'They looked better and fatter (Daniel 1:15)'
    },
    es: {
      prompt: 'Al final de la prueba, Daniel y sus compañeros se veían más delgados que los otros jóvenes.',
      answer: 'false',
      clarification: 'Se veían mejor y más robustos (Daniel 1:15)'
    }
  },
  {
    type: 'P',
    maxPoints: 2,
    seconds: 45,
    en: {
      prompt: 'In Daniel 2, what did the king threaten to do to the wise men if they could not tell him his dream?',
      answer: 'Cut them in pieces, make their houses an ash heap'
    },
    es: {
      prompt: 'En Daniel 2, ¿qué amenazó hacer el rey a los sabios si no le decían su sueño?',
      answer: 'Hacerlos pedazos, convertir sus casas en muladares'
    }
  },
  {
    type: 'FB',
    maxPoints: 1,
    seconds: 20,
    en: {
      prompt: 'The head of the image was of fine ___.',
      answer: 'gold'
    },
    es: {
      prompt: 'La cabeza de la imagen era de ___ fino.',
      answer: 'oro'
    }
  },
  {
    type: 'P',
    maxPoints: 5,
    seconds: 60,
    en: {
      prompt: 'Name the five materials of the image in Nebuchadnezzar’s dream.',
      answer: 'Gold, silver, bronze, iron, clay'
    },
    es: {
      prompt: 'Nombra los cinco materiales de la imagen del sueño de Nabucodonosor.',
      answer: 'Oro, plata, bronce, hierro, barro'
    }
  },
  {
    type: 'TF',
    maxPoints: 1,
    seconds: 15,
    en: {
      prompt: 'The stone that struck the image was cut out without hands.',
      answer: 'true',
      clarification: 'Daniel 2:34'
    },
    es: {
      prompt: 'La piedra que hirió la imagen fue cortada no con mano.',
      answer: 'true',
      clarification: 'Daniel 2:34'
    }
  },
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'In Daniel 3, how many cubits high was the golden image?',
      answer: 'Sixty cubits'
    },
    es: {
      prompt: 'En Daniel 3, ¿cuántos codos de altura tenía la estatua de oro?',
      answer: 'Sesenta codos'
    }
  },
  {
    type: 'FB',
    maxPoints: 1,
    seconds: 20,
    en: {
      prompt: 'The king set up the image in the plain of ___, in the province of Babylon.',
      answer: 'Dura'
    },
    es: {
      prompt: 'El rey levantó la estatua en el campo de ___, en la provincia de Babilonia.',
      answer: 'Dura'
    }
  },
  {
    type: 'P',
    maxPoints: 3,
    seconds: 45,
    en: {
      prompt: 'Give the Babylonian names of Hananiah, Mishael and Azariah.',
      answer: 'Shadrach, Meshach, Abed-Nego'
    },
    es: {
      prompt: 'Da los nombres babilónicos de Ananías, Misael y Azarías.',
      answer: 'Sadrac, Mesac, Abed-nego'
    }
  },
  {
    type: 'TF',
    maxPoints: 1,
    seconds: 15,
    en: {
      prompt: 'The king ordered the furnace heated five times hotter than usual.',
      answer: 'false',
      clarification: 'Seven times hotter (Daniel 3:19)'
    },
    es: {
      prompt: 'El rey ordenó que el horno se calentara cinco veces más de lo acostumbrado.',
      answer: 'false',
      clarification: 'Siete veces más (Daniel 3:19)'
    }
  },
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'How many men did the king see walking in the midst of the fire?',
      answer: 'Four'
    },
    es: {
      prompt: '¿Cuántos varones vio el rey paseándose en medio del fuego?',
      answer: 'Cuatro'
    }
  },
  {
    type: 'FB',
    maxPoints: 2,
    seconds: 25,
    en: {
      prompt: 'The form of the fourth is like the ___ of ___.',
      answer: 'Son | God'
    },
    es: {
      prompt: 'El aspecto del cuarto es semejante a ___ de los ___.',
      answer: 'hijo | dioses'
    }
  },
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'In Daniel 4, whom did the great tree in Nebuchadnezzar’s dream stand for?',
      answer: 'Nebuchadnezzar himself'
    },
    es: {
      prompt: 'En Daniel 4, ¿a quién representaba el gran árbol del sueño de Nabucodonosor?',
      answer: 'Al mismo Nabucodonosor'
    }
  },
  {
    type: 'TF',
    maxPoints: 1,
    seconds: 15,
    en: {
      prompt: 'Nebuchadnezzar was driven from men and ate grass like oxen.',
      answer: 'true',
      clarification: 'Daniel 4:33'
    },
    es: {
      prompt: 'Nabucodonosor fue echado de entre los hombres y comía hierba como los bueyes.',
      answer: 'true',
      clarification: 'Daniel 4:33'
    }
  },
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'How many “times” were to pass over Nebuchadnezzar?',
      answer: 'Seven'
    },
    es: {
      prompt: '¿Cuántos “tiempos” pasarían sobre Nabucodonosor?',
      answer: 'Siete'
    }
  },
  {
    type: 'FB',
    maxPoints: 1,
    seconds: 20,
    en: {
      prompt: 'Those who walk in ___ He is able to put down.',
      answer: 'pride'
    },
    es: {
      prompt: 'Él puede humillar a los que andan con ___.',
      answer: 'soberbia'
    }
  },
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'In Daniel 5, which king made a great feast for a thousand of his lords?',
      answer: 'Belshazzar'
    },
    es: {
      prompt: 'En Daniel 5, ¿qué rey hizo un gran banquete a mil de sus príncipes?',
      answer: 'Belsasar'
    }
  },
  {
    type: 'TF',
    maxPoints: 1,
    seconds: 15,
    en: {
      prompt: 'The queen told the king to call Shadrach to read the writing on the wall.',
      answer: 'false',
      clarification: 'She named Daniel (Daniel 5:10–12)'
    },
    es: {
      prompt: 'La reina dijo al rey que llamara a Sadrac para leer la escritura en la pared.',
      answer: 'false',
      clarification: 'Ella nombró a Daniel (Daniel 5:10–12)'
    }
  },
  {
    type: 'P',
    maxPoints: 4,
    seconds: 45,
    en: {
      prompt: 'What four words were written on the wall?',
      answer: 'MENE, MENE, TEKEL, UPHARSIN'
    },
    es: {
      prompt: '¿Qué cuatro palabras fueron escritas en la pared?',
      answer: 'MENE, MENE, TEKEL, UPARSIN'
    }
  },
  {
    type: 'FB',
    maxPoints: 2,
    seconds: 25,
    en: {
      prompt: 'You have been weighed in the ___ and found ___.',
      answer: 'balances | wanting'
    },
    es: {
      prompt: 'Pesado has sido en ___, y fuiste hallado ___.',
      answer: 'balanza | falto'
    }
  },
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'Who received the kingdom after Belshazzar was slain?',
      answer: 'Darius the Mede'
    },
    es: {
      prompt: '¿Quién tomó el reino después de que mataron a Belsasar?',
      answer: 'Darío de Media'
    }
  },
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: {
      prompt: 'In Daniel 6, how many satraps did Darius set over the kingdom?',
      answer: '120'
    },
    es: {
      prompt: 'En Daniel 6, ¿cuántos sátrapas puso Darío sobre el reino?',
      answer: '120'
    }
  },
  {
    type: 'TF',
    maxPoints: 1,
    seconds: 15,
    en: {
      prompt: 'Daniel prayed three times a day with his windows open toward Jerusalem.',
      answer: 'true',
      clarification: 'Daniel 6:10'
    },
    es: {
      prompt: 'Daniel oraba tres veces al día con las ventanas abiertas hacia Jerusalén.',
      answer: 'true',
      clarification: 'Daniel 6:10'
    }
  },
  {
    type: 'P',
    maxPoints: 2,
    seconds: 45,
    en: {
      prompt: 'Why could the king not change the decree once it was signed?',
      answer: 'It was a law of the Medes and Persians, which cannot be altered'
    },
    es: {
      prompt: '¿Por qué el rey no podía cambiar el decreto una vez firmado?',
      answer: 'Era ley de Media y de Persia, que no puede ser abrogada'
    }
  },
  {
    type: 'FB',
    maxPoints: 2,
    seconds: 25,
    en: {
      prompt: 'My God sent His ___ and shut the lions’ ___.',
      answer: 'angel | mouths'
    },
    es: {
      prompt: 'Mi Dios envió su ___, el cual cerró la ___ de los leones.',
      answer: 'ángel | boca'
    }
  },
  {
    type: 'P',
    maxPoints: 3,
    seconds: 45,
    en: {
      prompt: 'Who was cast into the den of lions after Daniel was taken out?',
      answer: 'The men who accused Daniel, their children, their wives'
    },
    es: {
      prompt: '¿Quiénes fueron echados en el foso de los leones después de sacar a Daniel?',
      answer: 'Los hombres que acusaron a Daniel, sus hijos, sus mujeres'
    }
  }
];
