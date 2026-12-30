import { PropsWithChildren, useEffect, useState } from 'react';
import { Animated, ViewStyle } from 'react-native';

type AnimatedEntryProps = PropsWithChildren<{
  delay?: number;
  duration?: number;
  translateY?: number;
  style?: ViewStyle;
}>;

export function AnimatedEntry({
  delay = 0,
  duration = 350,
  translateY = 12,
  style,
  children,
}: AnimatedEntryProps) {
  const [opacity] = useState(() => new Animated.Value(0));
  const [offset] = useState(() => new Animated.Value(translateY));

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration,
        delay,
        useNativeDriver: true,
      }),
      Animated.timing(offset, {
        toValue: 0,
        duration,
        delay,
        useNativeDriver: true,
      }),
    ]).start();
  }, [delay, duration, offset, opacity]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY: offset }] }]}>
      {children}
    </Animated.View>
  );
}
