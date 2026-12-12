import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
} from 'react-native';

// ─── Timing ──────────────────────────────────────────────────────────────────
const STAGGER_MS = 370;   // delay between each line starting
const LINE_MS    = 500;   // fade-in duration per line
const HOLD_MS    = 650;   // pause after all lines appear
const EXIT_MS    = 350;   // final fade-out duration

// ─── Content ─────────────────────────────────────────────────────────────────
const LINES = ['НАЙТИ', 'НОВЫЕ', 'ХОББИ', 'ТЕПЕРЬ ЛЕГКО'];

export default function IntroScreen() {
  const router = useRouter();

  const lineAnims   = useRef(LINES.map(() => new Animated.Value(0))).current;
  const spinnerAnim = useRef(new Animated.Value(0)).current;
  const screenAnim  = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // On web: if the user opened a deep link (e.g. /reset-password?token=…),
    // skip the intro and navigate straight to that path so the browser URL is
    // honoured and nothing is cancelled.
    // Только web: в нативном релизном билде `window` существует, а
    // `window.location` — нет (Expo полифилит его только в dev), и
    // деструктуризация undefined роняла приложение сразу после splash.
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
      const { pathname, search } = window.location;
      if (pathname && pathname !== '/' && pathname !== '/index.html') {
        router.replace((pathname + search) as any);
        return;
      }
    }

    // Vibrate once per line as it fades in
    const hapticTimers = LINES.map((_, i) =>
      setTimeout(() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }, i * STAGGER_MS)
    );

    const intro = Animated.sequence([
      // Lines appear one by one
      Animated.stagger(
        STAGGER_MS,
        lineAnims.map((anim) =>
          Animated.timing(anim, {
            toValue: 1,
            duration: LINE_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          })
        )
      ),
      // Spinner fades in
      Animated.timing(spinnerAnim, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
      // Hold
      Animated.delay(HOLD_MS),
      // Whole screen fades out → navigate
      Animated.timing(screenAnim, {
        toValue: 0,
        duration: EXIT_MS,
        easing: Easing.in(Easing.ease),
        useNativeDriver: true,
      }),
    ]);
    let navigated = false;
    const openEvents = () => {
      if (navigated) return;
      navigated = true;
      router.replace('/(tabs)/events');
    };
    const fallback = setTimeout(openEvents, 4500);
    intro.start(({ finished }) => { if (finished) openEvents(); });

    return () => {
      navigated = true;
      clearTimeout(fallback);
      hapticTimers.forEach(clearTimeout);
      intro.stop();
    };
  }, []);

  return (
    <Animated.View style={[styles.container, { opacity: screenAnim }]}>
      {/* ─── Animated text ──────────────────────────────────────────── */}
      <View style={styles.textBlock}>
        {LINES.map((word, i) => (
          <Animated.Text
            key={word}
            style={[
              styles.line,
              {
                opacity: lineAnims[i],
                transform: [
                  {
                    translateY: lineAnims[i].interpolate({
                      inputRange: [0, 1],
                      outputRange: [20, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            {word}
          </Animated.Text>
        ))}

        {/* Spinner appears after all lines */}
        <Animated.View style={[styles.spinnerWrap, { opacity: spinnerAnim }]}>
          <ActivityIndicator color="#181818" size="small" />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },

  // Text block — vertically centred, left-aligned
  textBlock: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  line: {
    fontFamily: 'Gramatika-Regular',
    fontSize: 52,
    lineHeight: 60,
    letterSpacing: -2,
    color: '#181818',
    textTransform: 'uppercase',
  },
  spinnerWrap: {
    marginTop: 28,
    alignSelf: 'flex-start',
  },
});
