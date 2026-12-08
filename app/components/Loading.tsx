const Loading = ({ loadingMessage }: { loadingMessage?: string }) => {
	return (
		<div className='flex flex-col items-center gap-3 text-center'>
			<span
				aria-hidden='true'
				className='h-7 w-7 rounded-full border-2 border-line/[0.14] border-t-brand animate-spin'
				style={{ animationDuration: '700ms' }}
			/>
			{loadingMessage && (
				<span className='text-t-md font-medium text-ink max-w-sm'>
					{loadingMessage}
				</span>
			)}
		</div>
	);
};

export default Loading;
