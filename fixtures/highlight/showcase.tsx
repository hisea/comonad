import { signal, View } from "nsh";

interface Greeting {
  name: string;
  count?: number;
}

/** Says hello, a few times. */
export function Greeting(props: Greeting) {
  const times = signal(props.count ?? 1);
  return (
    <View class="gap-2">
      <Text testID="hello">Hello, {props.name}!</Text>
      <Button onPress={() => times.update((n) => n + 1)}>Again {times()}</Button>
    </View>
  );
}
